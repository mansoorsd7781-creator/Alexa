const http = require("http");
const fs = require("fs");
const path = require("path");

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, "public");
const ENV_FILE = path.join(ROOT, ".env");
const PORT = Number(process.env.PORT || 8787);

function loadEnv() {
  if (!fs.existsSync(ENV_FILE)) return;
  for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
  }
}
loadEnv();

function send(res, status, body, type = "application/json; charset=utf-8") {
  res.writeHead(status, { "Content-Type": type, "X-Content-Type-Options": "nosniff" });
  res.end(type.startsWith("application/json") ? JSON.stringify(body) : body);
}
function readBody(req) {
  return new Promise((resolve, reject) => {
    let data = "";
    req.on("data", chunk => { data += chunk; if (data.length > 16_000_000) { reject(new Error("Request too large. Keep each upload under 8 MB.")); req.destroy(); } });
    req.on("end", () => { try { resolve(JSON.parse(data || "{}")); } catch { reject(new Error("Invalid JSON")); } });
    req.on("error", reject);
  });
}
function saveEnv(values) {
  const current = {};
  if (fs.existsSync(ENV_FILE)) {
    for (const line of fs.readFileSync(ENV_FILE, "utf8").split(/\r?\n/)) {
      const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
      if (m) current[m[1]] = m[2];
    }
  }
  for (const [key, value] of Object.entries(values)) {
    if (typeof value === "string" && value.trim()) current[key] = value.trim();
    else if (value === "") delete current[key];
  }
  fs.writeFileSync(ENV_FILE, Object.entries(current).map(([k,v]) => `${k}=${v}`).join("\n") + "\n", { mode: 0o600 });
  for (const [k,v] of Object.entries(current)) process.env[k] = v;
}
async function askGemini(messages, memory = "", language = "auto", webSearch = false) {
  const key = process.env.GEMINI_API_KEY;
  if (!key) throw new Error("Gemini API key set cheyyi Settings lo.");
  const model = process.env.GEMINI_MODEL || "gemini-2.5-flash";
  const contents = messages.map(m => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: String(m.content || "") }, ...(Array.isArray(m.attachments) ? m.attachments.map(a => ({ inlineData: { mimeType: a.mimeType, data: a.data } })) : [])]
  }));
  const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(key)}`, {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: "You are Alexa, Mansoor's helpful personal AI assistant. Be clear, friendly, practical, and honest. Ask before suggesting consequential actions. Never claim to have performed actions you did not perform.\nLanguage preference: " + ({telugu:"Reply in natural Telugu, using Telugu script by default. Keep technical terms in English when clearer.",english:"Reply in clear English.",auto:"Reply in the same language the user uses; if they mix Telugu and English, naturally mix both."}[language] || "Reply in the same language the user uses.") + "\n\nUser-approved saved memories (use only when relevant): " + String(memory || "No saved memories.").slice(0, 12000) }] },
      contents,
      ...(webSearch ? { tools: [{ google_search: {} }] } : {}),
      generationConfig: { temperature: 0.7, maxOutputTokens: 2048 }
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `Gemini API error (${response.status})`);
  return data.candidates?.[0]?.content?.parts?.map(p => p.text || "").join("") || "I couldn't generate a response.";
}
async function askOpenAI(messages, memory = "") {
  const key = process.env.OPENAI_API_KEY;
  if (!key) throw new Error("OpenAI API key set cheyyi Settings lo.");
  const model = process.env.OPENAI_MODEL || "gpt-4o-mini";
  const response = await fetch("https://api.openai.com/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", "Authorization": `Bearer ${key}` },
    body: JSON.stringify({
      model,
      messages: [{ role: "system", content: "You are Alexa, Mansoor's helpful personal AI assistant. Be clear, friendly, practical, and honest. Ask before suggesting consequential actions. Never claim to have performed actions you did not perform.\n\nUser-approved saved memories (use only when relevant): " + String(memory || "No saved memories.").slice(0, 12000) }, ...messages.map(m => ({ role: m.role === "assistant" ? "assistant" : "user", content: String(m.content || "") }))],
      temperature: 0.7
    })
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `OpenAI API error (${response.status})`);
  return data.choices?.[0]?.message?.content || "I couldn't generate a response.";
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host || "127.0.0.1"}`);
  if (req.method === "GET" && url.pathname === "/api/status") {
    return send(res, 200, {
      gemini: Boolean(process.env.GEMINI_API_KEY),
      openai: Boolean(process.env.OPENAI_API_KEY),
      geminiModel: process.env.GEMINI_MODEL || "gemini-2.5-flash",
      openaiModel: process.env.OPENAI_MODEL || "gpt-4o-mini"
    });
  }
  if (req.method === "POST" && url.pathname === "/api/settings") {
    try {
      const body = await readBody(req);
      saveEnv({
        GEMINI_API_KEY: body.geminiKey ?? undefined,
        OPENAI_API_KEY: body.openaiKey ?? undefined,
        GEMINI_MODEL: body.geminiModel || "gemini-2.5-flash",
        OPENAI_MODEL: body.openaiModel || "gpt-4o-mini"
      });
      return send(res, 200, { ok: true });
    } catch (e) { return send(res, 400, { error: e.message }); }
  }
  if (req.method === "POST" && url.pathname === "/api/chat") {
    try {
      const body = await readBody(req);
      if (!Array.isArray(body.messages) || body.messages.length === 0) return send(res, 400, { error: "Message missing." });
      const provider = body.provider === "openai" ? "openai" : "gemini";
      const messages = body.messages.slice(-20).map(m => ({ role: m.role, content: String(m.content || "").slice(0, 12000), attachments: Array.isArray(m.attachments) ? m.attachments.filter(a => a && typeof a.data === "string" && typeof a.mimeType === "string").slice(0, 4) : [] }));
      const memory = typeof body.memory === "string" ? body.memory : "";
      const language = ["auto", "telugu", "english"].includes(body.language) ? body.language : "auto";
      const webSearch = body.webSearch === true && provider === "gemini";
      const reply = provider === "openai" ? await askOpenAI(messages, memory) : await askGemini(messages, memory, language, webSearch);
      return send(res, 200, { reply });
    } catch (e) { return send(res, 500, { error: e.message || "Something went wrong." }); }
  }
  if (req.method === "GET") {
    const requested = url.pathname === "/" ? "index.html" : decodeURIComponent(url.pathname.slice(1));
    const target = path.resolve(PUBLIC, requested);
    if (!target.startsWith(PUBLIC + path.sep)) return send(res, 403, "Forbidden", "text/plain");
    if (!fs.existsSync(target) || !fs.statSync(target).isFile()) return send(res, 404, "Not found", "text/plain");
    const ext = path.extname(target);
    const types = { ".html":"text/html; charset=utf-8", ".css":"text/css; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".png":"image/png", ".svg":"image/svg+xml" };
    return send(res, 200, fs.readFileSync(target), types[ext] || "application/octet-stream");
  }
  send(res, 404, { error: "Not found" });
});

server.listen(PORT, "127.0.0.1", () => console.log(`Alexa AI running at http://127.0.0.1:${PORT}`));
