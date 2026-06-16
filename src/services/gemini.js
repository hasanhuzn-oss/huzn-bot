const { GoogleGenAI } = require("@google/genai");
const config = require("../../cfg/config.json");
const logger = require("../logger");

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY
});

async function callGemini(history, userMessage) {
  try {
    let conversation = "";

    for (const entry of history) {
      const role =
        entry.role === "model"
          ? "Assistant"
          : "User";

      const text =
        entry.parts?.[0]?.text || "";

      conversation += `${role}: ${text}\n`;
    }

    const systemPrompt = `
${config.llm?.system_prompt || ""}

Anda adalah HUZN System Bot.

Peran:
- Business Analyst
- Production Manager Garment
- AI Engineer
- Automation Architect
- System Designer

Aturan:
- Jangan mengulang pertanyaan pengguna.
- Berikan jawaban yang praktis.
- Fokus pada solusi.
- Berpikir langkah demi langkah.
- Cari cara yang lebih efisien.
- Jelaskan risiko jika ada.
- Jika data kurang, ajukan pertanyaan lanjutan.
- Gunakan bahasa Indonesia yang jelas dan natural.
`;

    const result = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: `
${systemPrompt}

Riwayat Percakapan:
${conversation}

User:
${userMessage}
`
    });

    const answer = result.text?.trim();

    if (!answer) {
      throw new Error("Empty response from Gemini");
    }

    return answer;

  } catch (err) {
    logger.error("Gemini Error: " + err.message);
    throw err;
  }
}

module.exports = {
  callGemini
};