// Fake fetch Response for tests that inject `fetchImpl`.
export function okJson(body) {
  return {
    ok: true,
    status: 200,
    json: async () => body,
    text: async () => JSON.stringify(body),
  };
}
