import express from "express";
import compression from "compression";
import path from "path";
import "dotenv/config";
import { fileURLToPath } from "url";
import handler from "../game.js";
import cronjob from "./cron.js";

/* CONFIG */
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const app = express();
const ENV = process.env;
const PORT = ENV.PORT || 5001;
const distPath = path.join(__dirname, "..", "..", "dist");

// cronjob.start();

app.set("trust proxy", 1);
app.use(compression());
app.use(express.json({ limit: "256kb" }));

/* API */
app.get("/api/v1/healthz", (req, res) => {
  res.json({ status: 200, success: true });
});
app.all("/api/game", handler);

/* STATIC + CACHE */
app.use("/assets", express.static(path.join(distPath, "assets"), { maxAge: "1y", immutable: true }));
app.use("/assets", (req, res) => res.sendStatus(404));
app.use("/models", express.static(path.join(distPath, "models"), { maxAge: "7d" }));
app.use("/models", (req, res) => res.sendStatus(404));

app.use(
  express.static(distPath, {
    maxAge: "1h",
    setHeaders(res, filePath) {
      if (filePath.endsWith(".html")) res.setHeader("Cache-Control", "no-cache");
    },
  }),
);

/* SERVE REACT BUILD */
app.get(/^(?!\/api).*/, (req, res) => {
  res.sendFile(path.join(distPath, "index.html"), { headers: { "Cache-Control": "no-cache" } });
});

/* MESSAGE RUNNING */
app.listen(PORT, () => {
  console.log("Server is running on PORT:", PORT);
});