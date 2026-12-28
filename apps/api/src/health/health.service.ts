import { Inject, Injectable } from "@nestjs/common";
import type { HealthOk } from "@brief-a-tickets/contracts";
import { LazyPrisma } from "../database/index.js";
import { ApiHttpException } from "../http/api-http.exception.js";

@Injectable()
export class HealthService {
  constructor(@Inject(LazyPrisma) private readonly database: LazyPrisma) {}

  async check(): Promise<HealthOk> {
    try {
      const prisma = this.database.getClient();
      await prisma.$queryRaw`SELECT 1`;
      const extensions = await prisma.$queryRaw<Array<{ extname: string }>>`
        SELECT extname FROM pg_extension WHERE extname = ${"vector"}
      `;
      if (extensions.length > 0) {
        return { db: "ok", pgvector: true };
      }
    } catch {
      throw new ApiHttpException(503, "SERVICE_UNAVAILABLE");
    }
    throw new ApiHttpException(503, "SERVICE_UNAVAILABLE");
  }
}
