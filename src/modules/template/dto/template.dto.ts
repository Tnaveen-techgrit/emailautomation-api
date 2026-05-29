import { IsString, IsEnum, IsOptional } from 'class-validator';

export class CreateTemplateDto {
  @IsString()
  name: string;

  @IsEnum(['birthday', 'anniversary', 'benefits', 'training', 'custom'])
  type: 'birthday' | 'anniversary' | 'benefits' | 'training' | 'custom';

  @IsString()
  subject: string;

  @IsString()
  htmlContent: string;

  @IsOptional()
  @IsString()
  textContent?: string;
}

export class UpdateTemplateDto {
  @IsOptional()
  @IsString()
  name?: string;

  @IsOptional()
  @IsString()
  subject?: string;

  @IsOptional()
  @IsString()
  htmlContent?: string;

  @IsOptional()
  @IsString()
  textContent?: string;

  @IsOptional()
  @IsString()
  imageUrl?: string;

  @IsOptional()
  imageConfig?: { x: number; y: number; width: number; height: number };
}
