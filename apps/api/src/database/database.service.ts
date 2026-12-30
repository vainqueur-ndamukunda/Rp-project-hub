import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Pool, PoolClient, QueryResult, QueryResultRow } from 'pg';

@Injectable()
export class DatabaseService implements OnModuleDestroy {
  private readonly logger = new Logger(DatabaseService.name);
  private readonly pool: Pool;

  constructor(config: ConfigService) {
    const sslEnabled = config.get<string>('DATABASE_SSL') === 'true';
    const caPath = config.get<string>('DATABASE_SSL_CA_PATH');
    let ssl: false | { rejectUnauthorized: true; ca?: string } = false;
    if (sslEnabled) {
      if (caPath) {
        const resolvedCaPath = resolve(process.cwd(), caPath);
        try {
          ssl = { rejectUnauthorized: true, ca: readFileSync(resolvedCaPath, 'utf8') };
        } catch (error) {
          const message = error instanceof Error ? error.message : String(error);
          throw new Error(`Failed to read DATABASE_SSL_CA_PATH (${resolvedCaPath}): ${message}`);
        }
      } else {
        ssl = { rejectUnauthorized: true };
      }
    }

    this.pool = new Pool({
      connectionString: config.getOrThrow<string>('DATABASE_URL'),
      ssl,
      max: Number(config.get<string>('DATABASE_POOL_MAX') ?? 10),
    });
  }

  getPool(): Pool {
    return this.pool;
  }

  async query<T extends QueryResultRow = QueryResultRow>(
    text: string,
    params: readonly unknown[] = [],
  ): Promise<QueryResult<T>> {
    return this.pool.query<T>(text, [...params]);
  }

  /**
   * Runs a single transaction. For serialization, use SELECT ... FOR UPDATE inside the callback.
   * Network calls (Storage API, LibreOffice) must happen outside this callback.
   */
  async withTransaction<T>(fn: (client: PoolClient) => Promise<T>): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const result = await fn(client);
      await client.query('COMMIT');
      return result;
    } catch (error) {
      await client.query('ROLLBACK');
      throw error;
    } finally {
      client.release();
    }
  }

  async healthCheck(): Promise<boolean> {
    try {
      await this.query('SELECT 1');
      return true;
    } catch (error) {
      this.logger.error('Database health check failed', error instanceof Error ? error.stack : String(error));
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.pool.end();
  }
}
