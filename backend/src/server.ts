import express from "express";

const app = express();
const port = Number(process.env.BACKEND_PORT ?? 3000);

app.get("/health", (_request, response) => {
  response.json({ status: "ok", service: "backend" });
});

app.listen(port, () => {
  console.info(`Backend service listening on port ${port}`);
});
