import app from "./app.js";

// Local development and plain Node hosting. (Vercel uses api/index.js instead.)
const PORT = Number(process.env.PORT ?? 3000);
app.listen(PORT, () => {
  console.log(`Hexigo CRM API on http://localhost:${PORT}`);
});
