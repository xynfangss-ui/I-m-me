import { Router, type IRouter } from "express";
import { HealthCheckResponse } from "@workspace/api-zod";

const router: IRouter = Router();

router.get("/healthz", (_req, res) => {
  const data = HealthCheckResponse.parse({ status: "ok" });
  res.json(data);
});

router.get("/bot/status", (_req, res) => {
  res.json({
    configured: Boolean(process.env.DISCORD_BOT_TOKEN),
    service: "discord-bot",
    features: ["tickets", "moderation", "audit-logs"],
  });
});

export default router;
