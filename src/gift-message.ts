/** Mensagem do presente: texto puro, sem caractere invisível e sem link (evita golpe e propaganda por presente). */
export function cleanGiftMessage(raw: string): string | null {
  const text = raw.normalize('NFKC').replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2060-\u2064\ufeff]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/(https?:|www\.|discord\.gg|\.(com|net|org|gg|io|me|ly|xyz|br)\b|@everyone|@here)/i.test(text)) return null;
  return text;
}
