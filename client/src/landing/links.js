// Where the landing page's buttons go.
//
//   Sign in / Buy produce / cooperative buttons → this app's login at /login.
//   Sell produce / WhatsApp buttons → a chat with the WhatsApp bot, when
//   VITE_WHATSAPP_NUMBER is set (international digits, e.g. 256700000000;
//   public, read at build time). Without it they scroll to the WhatsApp
//   section, which says the number is coming soon.

export function landingLinks(env) {
  const digits = String(env.VITE_WHATSAPP_NUMBER ?? '').replace(/\D/g, '');
  const whatsappNumber = digits.length >= 8 ? digits : '';
  return {
    signIn: '/login',
    whatsappNumber,
    /** Opens a chat with the bot; any first message starts sign-up there. */
    whatsapp(text = 'Hi') {
      return whatsappNumber
        ? `https://wa.me/${whatsappNumber}?text=${encodeURIComponent(text)}`
        : null;
    },
  };
}

export const links = landingLinks(import.meta.env);
