// Structured, one-line JSON logs (ship them to your log stack). `kind`: ai | crm | otp | rule | guardrail | handoff | whatsapp
export function log(phone, kind, message, detail = undefined) {
  console.log(JSON.stringify({ at: new Date().toISOString(), phone, kind, message, ...(detail !== undefined ? { detail } : {}) }));
}
