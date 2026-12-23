import "./load-env";
import "reflect-metadata";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { DocumentBuilder, SwaggerModule } from "@nestjs/swagger";
import { AppModule } from "./app.module";
import { configureApp } from "./configure-app";
import { env } from "./env";

const SWAGGER_PATH = "api-docs";

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    // Nest would also accept forms: `configureApp` declares the only parser.
    bodyParser: false,
  });

  configureApp(app);

  if (!env.isProduction) {
    const config = new DocumentBuilder().setTitle("Job Tracker API").setVersion("1.0").build();
    const document = SwaggerModule.createDocument(app, config);
    SwaggerModule.setup(SWAGGER_PATH, app, document);
  }

  await app.listen(env.port);
}

void bootstrap();
