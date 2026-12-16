import { Exam, ExamInputField, ExamReference, Patient } from '../entities';
import {
  isDescriptiveOrObservationField,
  matchesParameterName,
  resolveSideBySideReference,
  sanitizeReferenceText,
} from './ReportRendererService';

export { sanitizeReferenceText };

/**
 * SRP: Domain service responsible for HU-04
 * ("valores de referência dos exames cruzando espécie, sexo e faixa etária inicial/final em dias/meses").
 */
export class ReferenceResolverService {
  public calculateAgeInDays(birthDate: string, referenceDate?: string): number {
    const birth = new Date(birthDate);
    const ref = referenceDate ? new Date(referenceDate) : new Date();
    if (Number.isNaN(birth.getTime())) {
      return 365;
    }
    const diffMs = Math.max(0, ref.getTime() - birth.getTime());
    return Math.max(1, Math.floor(diffMs / (1000 * 60 * 60 * 24)));
  }

  public formatAgeLabel(ageDays: number): string {
    if (ageDays < 30) {
      return `${ageDays} dia(s)`;
    }
    if (ageDays < 365) {
      const months = Math.max(1, Math.floor(ageDays / 30));
      return `${months} mês(es) (${ageDays} dias)`;
    }
    const years = Math.floor(ageDays / 365);
    const remMonths = Math.floor((ageDays % 365) / 30);
    return remMonths > 0
      ? `${years} ano(s) e ${remMonths} mês(es) (${ageDays} dias)`
      : `${years} ano(s) (${ageDays} dias)`;
  }

  public enrichPatientWithAge(patient: Patient): Patient {
    const ageDays =
      typeof patient.age_days === 'number' && patient.age_days > 0
        ? patient.age_days
        : this.calculateAgeInDays(patient.birth_date);
    return {
      ...patient,
      age_days: ageDays,
      age_label: this.formatAgeLabel(ageDays),
    };
  }

  private isSpeciesCompatible(
    refSpeciesRaw: string | undefined,
    patientSpeciesRaw: string
  ): boolean {
    const refSpecies = String(refSpeciesRaw || '').trim().toLowerCase();
    const patientSpecies = String(patientSpeciesRaw || '').trim().toLowerCase();
    if (
      !refSpecies ||
      refSpecies === 'todos' ||
      refSpecies === 'todas' ||
      refSpecies === 'ambos'
    ) {
      return true;
    }
    if (!patientSpecies) {
      return false;
    }
    return refSpecies === patientSpecies;
  }

  private filterByPatientDemographics(
    refs: ExamReference[],
    species: string,
    gender: string,
    ageDays: number
  ): ExamReference[] {
    const normalizedGender = (gender || 'Ambos').trim().toUpperCase();

    // REGRA VETERINÁRIA CRÍTICA: NUNCA permitir fallback para outra espécie!
    const sameSpeciesRefs = refs.filter((ref) =>
      this.isSpeciesCompatible(ref.species, species)
    );
    if (sameSpeciesRefs.length === 0) {
      return [];
    }

    const exactMatches = sameSpeciesRefs.filter((ref) => {
      const genderMatch =
        ref.gender === 'Ambos' || (ref.gender || '').toUpperCase() === normalizedGender;
      const ageMatch = ageDays >= ref.min_age_days && ageDays <= ref.max_age_days;
      return genderMatch && ageMatch;
    });

    if (exactMatches.length > 0) {
      return exactMatches;
    }

    // Fallback permitido APENAS dentro da mesma espécie (ou genérica), nunca outra espécie
    return sameSpeciesRefs;
  }

  public resolveReferencesForPatient(
    allReferences: ExamReference[],
    examId: string,
    species: string,
    gender: string,
    ageDays: number,
    examContext?: {
      inputFields?: ExamInputField[];
      allExams?: Exam[];
    }
  ): ExamReference[] {
    const examRefs = allReferences.filter((ref) => ref.exam_id === examId);
    const baseResolved = this.filterByPatientDemographics(examRefs, species, gender, ageDays);

    const inputFields = examContext?.inputFields || [];
    const allExams = examContext?.allExams || [];
    const examById = new Map(allExams.map((e) => [e.id, e]));
    const currentExam = examById.get(examId);

    const combined = [...baseResolved];
    const seenIds = new Set(combined.map((r) => r.id));

    // Herança automática de referências do [057] HEMOGRAMA COMPLETO em painéis compostos
    // (ex.: [000] PAINEL CHECK UP 1 – Hemograma, ALT, FA, Creatinina, Ureia...)
    const normCurrentCode = String(currentExam?.code || '').trim().toUpperCase();
    const isPureHemograma =
      normCurrentCode === '057' ||
      normCurrentCode === '200' ||
      normCurrentCode === 'HEMO-01' ||
      examId === 'exam-hemograma';

    const hasHemogramaFields = inputFields.some((f) => {
      const k = String(f.field_name || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return (
        k === 'eritrocitos' ||
        k === 'hemacias' ||
        k === 'hemoglobina' ||
        k === 'hematocrito' ||
        k === 'leucocitos_totais'
      );
    });
    const nameIncludesHemograma = /hemograma/i.test(String(currentExam?.name || ''));

    if (!isPureHemograma && (hasHemogramaFields || nameIncludesHemograma)) {
      const hemoExam = allExams.find((e) => {
        const c = String(e.code || '').trim().toUpperCase();
        return c === '057' || c === 'HEMO-01' || e.id === 'exam-hemograma';
      });
      const hemoCandidateIds = new Set<string>(['exam-hemograma']);
      if (hemoExam?.id) hemoCandidateIds.add(hemoExam.id);

      const hemoRefs = allReferences.filter(
        (ref) => ref.exam_id !== examId && hemoCandidateIds.has(ref.exam_id)
      );
      if (hemoRefs.length > 0) {
        const matchedHemoRefs = this.filterByPatientDemographics(
          hemoRefs,
          species,
          gender,
          ageDays
        );
        for (const hRef of matchedHemoRefs) {
          if (!seenIds.has(hRef.id)) {
            seenIds.add(hRef.id);
            combined.push(hRef);
          }
        }
      }
    }

    if (inputFields.length === 0) {
      return combined;
    }

    // Verifica se existem campos analíticos do perfil ainda não cobertos pelas refs diretas/herdadas
    // e complementa com referências individuais compatíveis (mesma espécie/sexo/idade) cadastradas
    // em outros exames do catálogo (ex.: ALT/TGP e CREATININA individuais para o perfil [01CAT]).
    const baseSnapshot = combined.length > 0 ? this.buildReferenceSnapshotText(combined) : '';
    const normalizedGender = (gender || 'Ambos').trim().toUpperCase();

    const otherRefs = allReferences.filter((ref) => {
      if (ref.exam_id === examId) return false;
      const content = sanitizeReferenceText(String(ref.reference_text_content || ''));
      if (!content || /[|\n;]/.test(content)) return false;
      const speciesMatch = this.isSpeciesCompatible(ref.species, species);
      const genderMatch =
        ref.gender === 'Ambos' || (ref.gender || '').toUpperCase() === normalizedGender;
      const ageMatch = ageDays >= ref.min_age_days && ageDays <= ref.max_age_days;
      return speciesMatch && genderMatch && ageMatch;
    });

    if (otherRefs.length === 0) {
      return combined;
    }

    for (const field of inputFields) {
      const fName = field.field_name || '';
      const fLabel = field.field_label || fName;
      if (isDescriptiveOrObservationField(fName, fLabel)) continue;

      const alreadyCovered =
        resolveSideBySideReference(fName, fLabel, baseSnapshot, combined) !== '—';
      if (alreadyCovered) continue;

      const matchedIndividual = otherRefs.find((ref) => {
        if (seenIds.has(ref.id)) return false;
        const paramName = String(ref.parameter_name || '').trim();
        if (paramName && matchesParameterName(fName, fLabel, paramName)) {
          return true;
        }
        const linkedExam = examById.get(ref.exam_id);
        if (linkedExam?.name && matchesParameterName(fName, fLabel, linkedExam.name)) {
          return true;
        }
        return false;
      });

      if (matchedIndividual) {
        seenIds.add(matchedIndividual.id);
        const linkedExam = examById.get(matchedIndividual.exam_id);
        const enrichedParamName =
          (matchedIndividual.parameter_name || '').trim() ||
          linkedExam?.name ||
          fLabel;
        combined.push({
          ...matchedIndividual,
          parameter_name: enrichedParamName,
        });
      }
    }

    return combined;
  }

  public buildReferenceSnapshotText(references: ExamReference[]): string {
    if (!references || references.length === 0) {
      return 'Valores de referência padrão segundo literatura médico-veterinária vigente.';
    }
    return references
      .map((ref) => {
        const rangeLabel = `${ref.species} | Sexo: ${ref.gender} | Idade: ${ref.min_age_days} a ${ref.max_age_days} dias`;
        const content = sanitizeReferenceText(String(ref.reference_text_content || ''));
        const paramName = String(ref.parameter_name || '').trim();
        const isMultiLineOrKeyed = /[|\n;:]/.test(content);
        const formattedContent =
          paramName && content && !isMultiLineOrKeyed
            ? `${paramName}: ${content}`
            : content;
        return `[${rangeLabel}] ${formattedContent}`;
      })
      .join('\n');
  }
}
