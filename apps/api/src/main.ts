import "reflect-metadata";
import { createApp } from "./app.js";
import { ConfigValidationError, parseConfig, type AppConfig } from "./config/index.js";

function loadConfig(): AppConfig {
  try {
    return parseConfig(process.env);
  } catch (error) {
    if (error instanceof ConfigValidationError) {
      const issues = error.issues.map((issue) => `- ${issue.path}: ${issue.message}`).join("\n");
      console.error(`Invalid environment configuration:\n${issues}`);
    } else {
      console.error("Invalid environment configuration");
    }
    process.exit(1);
  }
}

async function bootstrap(): Promise<void> {
  const config = loadConfig();
  const app = await createApp(config);
  await app.listen(config.port);
}

bootstrap().catch(() => {
  console.error("Failed to start API");
  process.exit(1);
});
