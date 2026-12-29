import { IsInt, IsNotEmpty, IsOptional, IsString, MaxLength, Min } from 'class-validator';
import { IsPostgresUuid } from '../../common/validators/postgres-uuid.decorator';

export class InitiateUploadDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(255)
  fileName!: string;

  @IsInt()
  @Min(1)
  fileSize!: number;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  mimeType?: string;
}

export class FinalizeUploadDto {
  @IsPostgresUuid()
  uploadId!: string;
}
