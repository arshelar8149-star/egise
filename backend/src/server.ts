import express from "express";

const app = express();
const port = Number(process.env.BACKEND_PORT ?? 3000);

app.listen(port, () => {
  console.info(`Backend service listening on port ${port}`);
});
