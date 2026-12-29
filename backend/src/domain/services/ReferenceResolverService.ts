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

  private normalizeSpecies(raw: string | undefined): string {
    const cleaned = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toLowerCase();
    if (!cleaned || ['todos', 'todas', 'ambos', 'geral'].includes(cleaned)) {
      return '';
    }
    if (['canino', 'canina', 'cao', 'cachorro', 'cadela'].includes(cleaned)) return 'canino';
    if (['felino', 'felina', 'gato', 'gata'].includes(cleaned)) return 'felino';
    if (['equino', 'equina', 'cavalo', 'egua'].includes(cleaned)) return 'equino';
    if (['bovino', 'bovina'].includes(cleaned)) return 'bovino';
    return cleaned;
  }

  private normalizeGender(raw: string | undefined): 'M' | 'F' | 'AMBOS' {
    const cleaned = String(raw || '')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
    if (!cleaned || cleaned === 'AMBOS' || cleaned === 'TODOS' || cleaned === 'TODAS') {
      return 'AMBOS';
    }
    if (cleaned === 'M' || cleaned === 'MACHO' || cleaned === 'MASCULINO') {
      return 'M';
    }
    if (cleaned === 'F' || cleaned === 'FEMEA' || cleaned === 'FEMININO') {
      return 'F';
    }
    return 'AMBOS';
  }

  private isSpeciesCompatible(
    refSpeciesRaw: string | undefined,
    patientSpeciesRaw: string
  ): boolean {
    const refSpecies = this.normalizeSpecies(refSpeciesRaw);
    const patientSpecies = this.normalizeSpecies(patientSpeciesRaw);
    if (!refSpecies) {
      return true;
    }
    if (!patientSpecies) {
      return false;
    }
    return refSpecies === patientSpecies;
  }

  private deduplicateReferences(refs: ExamReference[], patientGender = 'AMBOS'): ExamReference[] {
    const normPatientGender = this.normalizeGender(patientGender);
    const isProfileBlock = (ref: ExamReference): boolean => {
      const param = String(ref.parameter_name || '').trim();
      if (!param) return true;
      const content = sanitizeReferenceText(String(ref.reference_text_content || ''));
      if (/[|\n;•]/.test(content)) return true;
      return /\b(canin[oa]|felin[oa]|equin[oa]|bovin[oa]|filhote|adulto|senior|s[eê]nior|idoso|perfil|painel|check[\s-]?up|hemograma|eritrograma|leucograma)\b/i.test(
        param
      );
    };

    const pickBetter = (a: ExamReference, b: ExamReference): ExamReference => {
      const aGender = this.normalizeGender(a.gender);
      const bGender = this.normalizeGender(b.gender);
      if (normPatientGender !== 'AMBOS') {
        const aExactGender = aGender === normPatientGender ? 1 : 0;
        const bExactGender = bGender === normPatientGender ? 1 : 0;
        if (aExactGender !== bExactGender) return bExactGender > aExactGender ? b : a;
      }
      // Prefer higher min_age_days on inclusive boundary overlaps (e.g. 365 days -> 365-2920 over 180-365)
      const aMin = Number(a.min_age_days ?? 0);
      const bMin = Number(b.min_age_days ?? 0);
      if (aMin !== bMin) return bMin > aMin ? b : a;
      // Tie-breaker: narrower age range is more specific
      const aSpan = Number(a.max_age_days ?? 9125) - aMin;
      const bSpan = Number(b.max_age_days ?? 9125) - bMin;
      if (aSpan !== bSpan) return bSpan < aSpan ? b : a;
      return a;
    };

    const grouped = new Map<string, ExamReference>();
    const seenContents = new Set<string>();

    for (const ref of refs) {
      const cleanText = sanitizeReferenceText(String(ref.reference_text_content || ''))
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();
      const contentKey = `${ref.exam_id}|${cleanText}`;
      if (cleanText && seenContents.has(contentKey)) {
        continue;
      }
      if (cleanText) {
        seenContents.add(contentKey);
      }

      const groupKey = [
        ref.exam_id,
        this.normalizeSpecies(ref.species),
        isProfileBlock(ref) ? '__profile__' : String(ref.parameter_name || '').trim().toLowerCase(),
      ].join('|');

      const existing = grouped.get(groupKey);
      if (!existing) {
        grouped.set(groupKey, ref);
      } else {
        grouped.set(groupKey, pickBetter(existing, ref));
      }
    }

    return Array.from(grouped.values());
  }

  private filterByPatientDemographics(
    refs: ExamReference[],
    species: string,
    gender: string,
    ageDays: number
  ): ExamReference[] {
    const normalizedGender = this.normalizeGender(gender);

    // REGRA VETERINÁRIA CRÍTICA: NUNCA permitir fallback para outra espécie!
    const sameSpeciesRefs = refs.filter((ref) =>
      this.isSpeciesCompatible(ref.species, species)
    );
    if (sameSpeciesRefs.length === 0) {
      return [];
    }

    const exactMatches = sameSpeciesRefs.filter((ref) => {
      const refGender = this.normalizeGender(ref.gender);
      const genderMatch =
        refGender === 'AMBOS' || normalizedGender === 'AMBOS' || refGender === normalizedGender;
      const ageMatch = ageDays >= ref.min_age_days && ageDays <= ref.max_age_days;
      return genderMatch && ageMatch;
    });

    if (exactMatches.length > 0) {
      return this.deduplicateReferences(exactMatches, normalizedGender);
    }

    // Fallback permitido APENAS dentro da mesma espécie (ou genérica), nunca outra espécie
    return this.deduplicateReferences(sameSpeciesRefs, normalizedGender);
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
    const inputFields = examContext?.inputFields || [];
    const allExams = examContext?.allExams || [];
    const examById = new Map(allExams.map((e) => [e.id, e]));
    const currentExam = examById.get(examId);

    let examRefs = allReferences.filter((ref) => ref.exam_id === examId);
    // Variant code fallback (e.g. 000VP -> 000, 057VP -> 057) when the variant has no direct refs yet
    if (examRefs.length === 0 && currentExam?.code) {
      const rawCode = String(currentExam.code).trim().toUpperCase();
      const variantMatch = rawCode.match(/^(\d{1,3})[A-Z]{1,6}$/);
      if (variantMatch) {
        const baseCode = variantMatch[1].padStart(3, '0');
        const baseExam = allExams.find(
          (e) => e.id !== examId && String(e.code || '').trim().toUpperCase() === baseCode
        );
        if (baseExam) {
          examRefs = allReferences.filter((ref) => ref.exam_id === baseExam.id);
        }
      }
    }

    const baseResolved = this.filterByPatientDemographics(examRefs, species, gender, ageDays);

    const combined = [...baseResolved];
    const seenIds = new Set(combined.map((r) => r.id));

    // Herança automática de referências do [057] HEMOGRAMA COMPLETO em painéis compostos
    // (ex.: [000] PAINEL CHECK UP 1 – Hemograma, ALT, FA, Creatinina, Ureia...)
    const normCurrentCode = String(currentExam?.code || '').trim().toUpperCase();
    const baseCurrentCode = normCurrentCode.replace(/[A-Z]+$/, '');
    const isPureHemograma =
      normCurrentCode === '057' ||
      normCurrentCode === '200' ||
      normCurrentCode === 'HEMO-01' ||
      baseCurrentCode === '057' ||
      baseCurrentCode === '200' ||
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

    // Verifica se as referências próprias do painel já cobrem os parâmetros centrais do Hemograma
    // para evitar duplicação no rodapé ("Hemograma -> Bioquímicos -> Hemograma").
    const baseSnapshotForHemoCheck =
      baseResolved.length > 0 ? this.buildReferenceSnapshotText(baseResolved) : '';
    const coreHemoParams: Array<[string, string]> = [
      ['eritrocitos', 'Hemácias'],
      ['hemoglobina', 'Hemoglobina'],
      ['hematocrito', 'Hematócrito'],
      ['leucocitos_totais', 'Leucócitos Totais'],
    ];
    const coveredCoreHemoCount = baseSnapshotForHemoCheck
      ? coreHemoParams.filter(
          ([fName, fLabel]) =>
            resolveSideBySideReference(fName, fLabel, baseSnapshotForHemoCheck, baseResolved) !== '—'
        ).length
      : 0;
    const baseAlreadyCoversHemograma = coveredCoreHemoCount >= 2;

    if (!isPureHemograma && !baseAlreadyCoversHemograma && (hasHemogramaFields || nameIncludesHemograma)) {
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

    // Não herdar referências individuais de outros exames em exames não-analíticos
    // (microbiologia, cultura, citologia, histopatologia, parasitologia, antibiograma, etc.)
    const normExamIdentity = `${currentExam?.section || ''} ${currentExam?.name || ''}`
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase();
    const isNonAnalyteExam =
      /\b(cultura|urocultura|coprocultura|hemocultura|antibiograma|citologia|citopatolog\w*|histopatolog\w*|microbiologia|bacteriologia|micologia|fungos?|parasitolog\w*|coproparasitolog\w*|raspado|tricograma|biopsia|necropsia|swab)\b/i.test(
        normExamIdentity
      );
    if (isNonAnalyteExam) {
      return combined;
    }

    // Verifica se existem campos analíticos do perfil ainda não cobertos pelas refs diretas/herdadas
    // e complementa com referências individuais compatíveis (mesma espécie/sexo/idade) cadastradas
    // em outros exames do catálogo (ex.: ALT/TGP, CREATININA, GLICOSE/GLICEMIA, PROTEÍNA TOTAL).
    const baseSnapshot = combined.length > 0 ? this.buildReferenceSnapshotText(combined) : '';
    const normalizedGender = this.normalizeGender(gender);

    const isCompositePanelExamName = (rawName: string): boolean => {
      const n = String(rawName || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();
      return /^(painel|perfil|check\s*up)\b/.test(n) || n.includes(',');
    };

    const matchesExamOrParamName = (fName: string, fLabel: string, candidate: string): boolean => {
      const trimmed = String(candidate || '').trim();
      if (!trimmed) return false;
      if (matchesParameterName(fName, fLabel, trimmed)) return true;
      if (trimmed.includes('/')) {
        return trimmed
          .split('/')
          .map((p) => p.trim())
          .filter(Boolean)
          .some((part) => matchesParameterName(fName, fLabel, part));
      }
      return false;
    };

    const sameSpeciesOtherRefs = allReferences.filter((ref) => {
      if (ref.exam_id === examId) return false;
      const content = sanitizeReferenceText(String(ref.reference_text_content || ''));
      if (!content) return false;
      return this.isSpeciesCompatible(ref.species, species);
    });

    if (sameSpeciesOtherRefs.length === 0) {
      return combined;
    }

    const isExactDemographic = (ref: ExamReference): boolean => {
      const refGender = this.normalizeGender(ref.gender);
      const genderMatch =
        refGender === 'AMBOS' || normalizedGender === 'AMBOS' || refGender === normalizedGender;
      const ageMatch = ageDays >= ref.min_age_days && ageDays <= ref.max_age_days;
      return genderMatch && ageMatch;
    };

    // Prioriza refs exatas (espécie+sexo+idade), com fallback dentro da mesma espécie
    const orderedOtherRefs = [
      ...sameSpeciesOtherRefs.filter(isExactDemographic),
      ...sameSpeciesOtherRefs.filter((r) => !isExactDemographic(r)),
    ];

    for (const field of inputFields) {
      if (field.field_type !== 'number') continue;
      const fName = field.field_name || '';
      const fLabel = field.field_label || fName;
      if (isDescriptiveOrObservationField(fName, fLabel)) continue;

      const alreadyCovered =
        resolveSideBySideReference(fName, fLabel, baseSnapshot, combined) !== '—';
      if (alreadyCovered) continue;

      let chosenRef: ExamReference | null = null;
      let chosenValue: string | null = null;

      for (const ref of orderedOtherRefs) {
        if (seenIds.has(ref.id)) continue;
        const linkedExam = examById.get(ref.exam_id);
        const linkedName = String(linkedExam?.name || '').trim();
        const linkedIsComposite = isCompositePanelExamName(linkedName);
        const paramName = String(ref.parameter_name || '').trim();
        const content = sanitizeReferenceText(String(ref.reference_text_content || ''));
        const isMultiSegment = /[|\n;•]/.test(content);

        // 1) Referência individual (sem múltiplos segmentos): casa por parameter_name ou nome de exame NÃO-composto
        if (!isMultiSegment) {
          const matchedByParam = paramName && matchesExamOrParamName(fName, fLabel, paramName);
          const matchedByExam =
            !linkedIsComposite && linkedName && matchesExamOrParamName(fName, fLabel, linkedName);
          if (matchedByParam || matchedByExam) {
            chosenRef = ref;
            chosenValue = content;
            break;
          }
          continue;
        }

        // 2) Exame não-composto com múltiplas linhas (ex.: PROTEÍNA TOTAL E FRAÇÕES ou GLICOSE com sub-linhas):
        //    extrai apenas o segmento correspondente ao campo para não vazar o bloco inteiro
        if (!linkedIsComposite) {
          const extracted = resolveSideBySideReference(fName, fLabel, content);
          if (extracted && extracted !== '—') {
            chosenRef = ref;
            chosenValue = extracted;
            break;
          }
        }
      }

      if (chosenRef && chosenValue) {
        seenIds.add(chosenRef.id);
        combined.push({
          ...chosenRef,
          parameter_name: fLabel,
          reference_text_content: chosenValue,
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
