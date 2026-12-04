import { Signature } from '../../domain/entities';
import { NotFoundError, ValidationError } from '../../domain/errors/AppError';
import { ISignatureRepository } from '../../domain/repositories/IVetLifeRepository';

export const MAX_REGISTERED_SIGNATURES = 6;

export class SignatureUseCases {
  constructor(private readonly signatureRepo: ISignatureRepository) {}

  public async listSignatures(activeOnly = false): Promise<Signature[]> {
    return this.signatureRepo.listSignatures(activeOnly);
  }

  public async createSignature(input: {
    name: string;
    image_data_url: string;
    is_active?: boolean;
    display_order?: number;
  }): Promise<Signature> {
    const cleanName = (input.name || '').trim();
    const cleanImage = (input.image_data_url || '').trim();

    if (cleanName.length < 2) {
      throw new ValidationError('Informe o nome da pessoa responsável pela assinatura.');
    }
    if (!cleanImage || !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(cleanImage)) {
      throw new ValidationError(
        'Envie uma imagem de assinatura válida (PNG, JPG ou WebP em formato Data URL).'
      );
    }

    const existing = await this.signatureRepo.listSignatures(false);
    if (existing.length >= MAX_REGISTERED_SIGNATURES) {
      throw new ValidationError('Limite máximo de 6 assinaturas cadastradas atingido.');
    }

    const nextOrder =
      input.display_order !== undefined && Number.isFinite(Number(input.display_order))
        ? Math.max(0, Math.floor(Number(input.display_order)))
        : existing.length;

    return this.signatureRepo.createSignature({
      name: cleanName,
      image_data_url: cleanImage,
      is_active: input.is_active !== undefined ? Boolean(input.is_active) : true,
      display_order: nextOrder,
    });
  }

  public async updateSignature(
    id: string,
    input: {
      name?: string;
      image_data_url?: string;
      is_active?: boolean;
      display_order?: number;
    }
  ): Promise<Signature> {
    const current = await this.signatureRepo.findSignatureById(id);
    if (!current) {
      throw new NotFoundError(`Assinatura '${id}' não encontrada.`);
    }

    const patch: Partial<Omit<Signature, 'id' | 'created_at'>> = {};
    if (input.name !== undefined) {
      const cleanName = input.name.trim();
      if (cleanName.length < 2) {
        throw new ValidationError('Informe o nome da pessoa responsável pela assinatura.');
      }
      patch.name = cleanName;
    }
    if (input.image_data_url !== undefined) {
      const cleanImage = input.image_data_url.trim();
      if (!cleanImage || !/^data:image\/(png|jpeg|jpg|webp);base64,/i.test(cleanImage)) {
        throw new ValidationError(
          'Envie uma imagem de assinatura válida (PNG, JPG ou WebP em formato Data URL).'
        );
      }
      patch.image_data_url = cleanImage;
    }
    if (input.is_active !== undefined) {
      patch.is_active = Boolean(input.is_active);
    }
    if (input.display_order !== undefined && Number.isFinite(Number(input.display_order))) {
      patch.display_order = Math.max(0, Math.floor(Number(input.display_order)));
    }

    return this.signatureRepo.updateSignature(id, patch);
  }

  public async deleteSignature(id: string): Promise<void> {
    const current = await this.signatureRepo.findSignatureById(id);
    if (!current) {
      throw new NotFoundError(`Assinatura '${id}' não encontrada.`);
    }
    await this.signatureRepo.deleteSignature(id);
  }
}
