import type { NestExpressApplication } from "@nestjs/platform-express";
import helmet from "helmet";
import { env } from "./env";

/** HTTP settings shared by the server and its tests. */
export function configureApp(app: NestExpressApplication): void {
  // X-Forwarded-For is only believed from a private address (the reverse proxy), so that each
  // visitor gets their own rate limit and nobody reaching the API directly can pick theirs.
  app.set("trust proxy", "uniquelocal");
  app.use(helmet());
  app.enableCors({ origin: env.webAngularOrigin });
  // JSON only: it is the one format the routes are specified and tested for.
  app.useBodyParser("json");
}
