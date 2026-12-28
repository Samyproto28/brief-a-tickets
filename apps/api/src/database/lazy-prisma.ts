import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import { PrismaClient } from "@prisma/client";
import { APP_CONFIG, type AppConfig } from "../config/index.js";

@Injectable()
export class LazyPrisma implements OnModuleDestroy {
  private client: PrismaClient | undefined;

  constructor(@Inject(APP_CONFIG) private readonly config: AppConfig) {}

  getClient(): PrismaClient {
    if (this.client === undefined) {
      this.client = new PrismaClient({ datasourceUrl: this.config.database.url });
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client === undefined) {
      return;
    }
    const client = this.client;
    this.client = undefined;
    await client.$disconnect();
  }
}
