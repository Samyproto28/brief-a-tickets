import { Inject, Injectable } from "@nestjs/common";
import type { HealthOk } from "@brief-a-tickets/contracts";
import { LazyPrisma } from "../database/index.js";
import { ApiHttpException } from "../http/api-http.exception.js";

@Injectable()
export class HealthService {
  constructor(@Inject(LazyPrisma) private readonly database: LazyPrisma) {}

  async check(): Promise<HealthOk> {
    if (await this.isReady()) {
      return { db: "ok", pgvector: true };
    }
    throw new ApiHttpException("SERVICE_UNAVAILABLE");
  }

  private async isReady(): Promise<boolean> {
    try {
      const prisma = this.database.getClient();
      await prisma.$queryRaw`SELECT 1`;
      const extensions = await prisma.$queryRaw<Array<{ extname: string }>>`
        SELECT extname FROM pg_extension WHERE extname = ${"vector"}
      `;
      return extensions.length > 0;
    } catch {
      return false;
    }
  }
}
