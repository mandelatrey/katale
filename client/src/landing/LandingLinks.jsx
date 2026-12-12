import { Link } from 'react-router-dom';
import { links } from './links';

/** Sign in: this app's login screen. */
export function SignInLink({ children, ...props }) {
  return (
    <Link to={links.signIn} {...props}>
      {children}
    </Link>
  );
}

/**
 * Opens a WhatsApp chat with the Agribridge bot. Without a configured number
 * it falls back to `fallback` (by default the WhatsApp section of the page).
 */
export function WhatsAppLink({ text, fallback = '#how-it-works', children, ...props }) {
  const href = links.whatsapp(text);
  return href ? (
    <a href={href} target="_blank" rel="noopener noreferrer" {...props}>
      {children}
    </a>
  ) : (
    <a href={fallback} {...props}>
      {children}
    </a>
  );
}
