import { Controller, Get, ServiceUnavailableException } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { DatabaseService } from '../database/database.service';
import { Public } from '../auth/public.decorator';

@ApiTags('health')
@Controller('health')
export class HealthController {
  constructor(private readonly db: DatabaseService) {}

  @Public()
  @Get()
  async check(): Promise<{ status: string; database: string; timestamp: string }> {
    const ok = await this.db.healthCheck();
    if (!ok) {
      throw new ServiceUnavailableException('Database unavailable');
    }
    return { status: 'ok', database: 'ok', timestamp: new Date().toISOString() };
  }
}
