import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Menu, Plus, Sprout, ShoppingBasket, X } from 'lucide-react';
import Lenis from 'lenis';
import 'lenis/dist/lenis.css';
import { links } from './links';
import { CinematicLandscape } from './CinematicLandscape';
import LandingWhatsApp from './LandingWhatsApp';
import { SignInLink, WhatsAppLink } from './LandingLinks';
import { useLandingMotionPreference } from './useLandingMotion';
import './landing.css';

// The public home page: what signed-out visitors see at "/". It needs no
// account or API; its sign-in buttons open this app's login at /login (see
// links.js). It uses the app's own tokens and type, so the page and the
// product read as one thing.

const navigation = [
  { href: '#marketplace', label: 'Marketplace' },
  { href: '#how-it-works', label: 'WhatsApp' },
  { href: '#cooperatives', label: 'For cooperatives' },
];

const sampleSupply = [
  { crop: 'White maize', place: 'Nakaseke', quantity: '600 kg', image: 'fields' },
  { crop: 'Dry beans', place: 'Mbale', quantity: '400 kg', image: 'market' },
  { crop: 'Fresh cassava', place: 'Jinja', quantity: '250 kg', image: 'harvest' },
];

const purchaseSteps = [
  'Find the supply you need',
  'Send a purchase request',
  'The seller accepts the terms',
  'Arrange payment and collection',
];

/** The Agribridge logo, drawn in the current text colour. Its link names it. */
function Logo() {
  return <span className="lp-logo" aria-hidden="true" />;
}

function useOnline() {
  const [online, setOnline] = useState(
    () => typeof navigator === 'undefined' || navigator.onLine !== false,
  );
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

export default function Landing() {
  const online = useOnline();
  const { paused, toggle } = useLandingMotionPreference();
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef(null);

  // The app's global CSS centres #root and fixes it to the viewport height,
  // which suits the dashboard but would clip this long page. Undo that while
  // the landing page is on screen, before the first paint.
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.classList.add('lp-active');
    return () => html.classList.remove('lp-active');
  }, []);

  // A light smoothing of wheel and trackpad scrolling (touch stays native).
  // Lenis turns itself off under prefers-reduced-motion. Anchor links glide
  // to their section; the sections' scroll-margin-top (landing.css) stops
  // them below the fixed header.
  useEffect(() => {
    const lenis = new Lenis({
      autoRaf: true,
      lerp: 0.12,
      allowNestedScroll: true,
      anchors: true,
    });
    return () => lenis.destroy();
  }, []);

  const closeMenu = () => setMenuOpen(false);

  return (
    <div className="landing-page">
      <a
        className="lp-skip-link"
        href="#landing-main"
        onClick={() => document.getElementById('landing-main')?.focus({ preventScroll: true })}
      >
        Skip to content
      </a>

      <header className="lp-header">
        <div className="lp-width lp-header-row">
          <Link className="lp-home-link" to="/" aria-label="Agribridge home">
            <Logo />
          </Link>
          <nav className="lp-nav" aria-label="Sections">
            {navigation.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
          </nav>
          <SignInLink className="lp-button lp-button-secondary lp-header-sign-in">
            Sign in
          </SignInLink>
          <button
            type="button"
            ref={menuRef}
            className="lp-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="landing-mobile-menu"
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <X size={20} aria-hidden="true" /> : <Menu size={20} aria-hidden="true" />}
            Menu
          </button>
        </div>
        <nav
          className="lp-mobile-menu lp-width"
          id="landing-mobile-menu"
          aria-label="Sections"
          hidden={!menuOpen}
          onKeyDown={(event) => {
            if (event.key === 'Escape') {
              closeMenu();
              menuRef.current?.focus();
            }
          }}
        >
          {navigation.map((item) => (
            <a key={item.href} href={item.href} onClick={closeMenu}>
              {item.label}
            </a>
          ))}
          <SignInLink onClick={closeMenu}>Sign in</SignInLink>
        </nav>
        {!online && (
          <p className="lp-offline lp-width" role="status">
            You’re offline. You can read this page; reconnect to sign in or message us.
          </p>
        )}
      </header>

      <main id="landing-main" tabIndex={-1}>
        <section className="lp-hero" aria-labelledby="landing-title">
          <div className="lp-hero-copy">
            <h1 id="landing-title" className="lp-hero-title">
              Know <span className="lp-ruled">the price</span> before you load the truck.
            </h1>
            <p className="lp-hero-lede">
              Agribridge tracks produce prices across Uganda’s markets and puts farmers,
              cooperatives and buyers in touch, on the web and on WhatsApp.
            </p>
            <div className="lp-actions">
              <SignInLink className="lp-button lp-button-primary">
                <ShoppingBasket size={18} aria-hidden="true" />
                Buy produce
              </SignInLink>
              <WhatsAppLink className="lp-button lp-button-on-ink">
                <Sprout size={18} aria-hidden="true" />
                Sell produce
              </WhatsAppLink>
            </div>
            <p className="lp-hero-note">
              {links.whatsappNumber
                ? 'Sell produce opens a chat with Agribridge on WhatsApp. '
                : ''}
              No payments are taken on this site. <a href="#how-it-works">See how it works</a>
            </p>
          </div>
          <CinematicLandscape paused={paused} onTogglePause={toggle} />
        </section>

        <section className="lp-section lp-width" id="marketplace" aria-labelledby="marketplace-title">
          <div className="lp-section-head">
            <h2 id="marketplace-title">One market for both sides of the trade</h2>
            <p>
              Find produce, see who grew it and where, and agree the next step with them directly.
            </p>
          </div>
          <div className="lp-market-grid">
            <div className="lp-audiences">
              <div className="lp-audience">
                <ShoppingBasket size={22} aria-hidden="true" />
                <div>
                  <h3>For buyers</h3>
                  <p>
                    Tell us the crop, the quantity and where it should be delivered. Sign in to
                    follow your orders, payments and statements in one place.
                  </p>
                  <SignInLink className="lp-link">
                    Sign in to buy <ArrowRight size={16} aria-hidden="true" />
                  </SignInLink>
                </div>
              </div>
              <div className="lp-audience">
                <Sprout size={22} aria-hidden="true" />
                <div>
                  <h3>For farmers and cooperatives</h3>
                  <p>
                    Join on WhatsApp in a minute. Check market prices, find nearby markets and see
                    what Agribridge is buying, then agree quality, price and collection.
                  </p>
                  <WhatsAppLink className="lp-link">
                    Message us on WhatsApp <ArrowUpRight size={16} aria-hidden="true" />
                  </WhatsAppLink>
                  <SignInLink className="lp-link lp-link-quiet">Or sign in to your account</SignInLink>
                </div>
              </div>
            </div>

            <div className="lp-sheet lp-supply" role="group" aria-labelledby="supply-title">
              <div className="lp-supply-head">
                <h3 id="supply-title">What are you sourcing?</h3>
                <p>Sample listings, not live stock</p>
              </div>
              <ul className="lp-supply-list">
                {sampleSupply.map((item) => (
                  <li key={item.crop}>
                    <SignInLink aria-label={`Sign in to buy ${item.crop.toLowerCase()}`}>
                      <img
                        src={`/images/agribridge-${item.image}-640.webp`}
                        width={56}
                        height={56}
                        loading="lazy"
                        alt=""
                      />
                      <span className="lp-supply-name">
                        <strong>{item.crop}</strong>
                        <small>Sample grower, {item.place}</small>
                      </span>
                      <span className="lp-supply-qty figure">{item.quantity}</span>
                    </SignInLink>
                  </li>
                ))}
              </ul>
              <SignInLink className="lp-button lp-button-secondary lp-button-wide">
                Browse produce <ArrowRight size={16} aria-hidden="true" />
              </SignInLink>
            </div>
          </div>

          <div className="lp-path">
            <h3 id="path-title">How a purchase moves forward</h3>
            <ol aria-labelledby="path-title">
              {purchaseSteps.map((text) => (
                <li key={text}>{text}</li>
              ))}
            </ol>
            <p className="lp-path-note">
              A request is not a confirmed sale. Payments through a provider are planned; no
              checkout or transfer is active.
            </p>
          </div>
        </section>

        <LandingWhatsApp />

        <section className="lp-cooperative" id="cooperatives" aria-labelledby="cooperative-title">
          <picture className="lp-cooperative-photo" aria-hidden="true">
            <source media="(max-width: 760px)" srcSet="/images/agribridge-dawn-640.webp" />
            <img
              src="/images/agribridge-dawn-1536.webp"
              alt=""
              loading="lazy"
              width={1536}
              height={1024}
            />
          </picture>
          <div className="lp-section lp-width lp-cooperative-grid">
            <div className="lp-cooperative-intro">
              <h2 id="cooperative-title">Run a farmer network from one screen</h2>
              <p>
                For cooperatives and purchasing teams: coordinate supply across growers, see what
                buyers have asked for, and keep everyone informed as a harvest moves toward
                collection.
              </p>
              <SignInLink className="lp-button lp-button-on-ink">
                Sign in for cooperative tools <ArrowRight size={16} aria-hidden="true" />
              </SignInLink>
            </div>
            <ul className="lp-cooperative-list">
              <li>
                <h3>Keep growers together</h3>
                <p>Each network’s growers, contact person and crops are kept in one place.</p>
              </li>
              <li>
                <h3>See harvests coming</h3>
                <p>
                  Record when each network’s crops will be ready, so buying and collection can be
                  planned ahead.
                </p>
              </li>
              <li>
                <h3>Keep orders and payments straight</h3>
                <p>
                  Track transactions, payments and statements. Farmers can check theirs on
                  WhatsApp.
                </p>
              </li>
            </ul>
          </div>
        </section>

        <section className="lp-section lp-width lp-faq" aria-labelledby="faq-title">
          <div>
            <h2 id="faq-title">Before you start</h2>
            <p>What people usually ask first.</p>
          </div>
          <div className="lp-faq-list">
            <details>
              <summary>
                Can I buy and sell through Agribridge?
                <Plus size={20} aria-hidden="true" />
              </summary>
              <p>
                Yes. Farmers join on WhatsApp, check prices and see what Agribridge is buying.
                Buyers and cooperative staff <SignInLink>sign in</SignInLink> to follow orders,
                payments and statements; the Agribridge team sets up those accounts. Quantity,
                quality, price and collection are agreed before an order is confirmed.
              </p>
            </details>
            <details>
              <summary>
                Can I message Agribridge on WhatsApp now?
                <Plus size={20} aria-hidden="true" />
              </summary>
              {links.whatsappNumber ? (
                <p>
                  Yes. <WhatsAppLink>Open a chat with Agribridge</WhatsAppLink>, send any message
                  and answer three short questions to join. Then ask about prices, nearby markets or
                  what we’re buying. Reply STOP at any time to pause messages. WhatsApp needs an
                  internet connection, and mobile data charges may apply.
                </p>
              ) : (
                <p>
                  Our WhatsApp number is coming soon. Until then, cooperative staff and buyers can{' '}
                  <SignInLink>sign in</SignInLink>.
                </p>
              )}
            </details>
            <details>
              <summary>
                Can I use a voice note or speak Luganda?
                <Plus size={20} aria-hidden="true" />
              </summary>
              <p>
                Not yet. Please type your messages in English for now. Voice notes and Luganda are
                planned.
              </p>
            </details>
            <details>
              <summary>
                Who buys my produce, and how would I get paid?
                <Plus size={20} aria-hidden="true" />
              </summary>
              <p>
                Agribridge and the buyers we work with. We help agree quantity, quality and
                collection; a request is not a confirmed sale. Payments are made directly, not on
                this site, and farmers can check their payments on WhatsApp.
              </p>
            </details>
            <details id="data-privacy">
              <summary>
                How is my information handled?
                <Plus size={20} aria-hidden="true" />
              </summary>
              <p>
                Your WhatsApp number identifies your account, so you only see your own orders and
                payments. We use your answers to set up your account and only send updates if you
                agreed to them; reply STOP to pause messages.
              </p>
              <p>
                Questions you send on WhatsApp may be answered with the help of an AI service.
                Please don’t share sensitive personal information. For access, correction or
                deletion requests, contact the Agribridge team.
              </p>
            </details>
          </div>
        </section>

        <section className="lp-closing" aria-labelledby="closing-title">
          <div className="lp-width lp-closing-row">
            <h2 id="closing-title">Start with today’s prices.</h2>
            <div className="lp-actions">
              <SignInLink className="lp-button lp-button-primary">Buy produce</SignInLink>
              <WhatsAppLink className="lp-button lp-button-secondary">Sell produce</WhatsAppLink>
            </div>
          </div>
        </section>
      </main>

      <footer className="lp-footer">
        <div className="lp-width lp-footer-row">
          <Link className="lp-home-link" to="/" aria-label="Agribridge home">
            <Logo />
          </Link>
          <nav aria-label="Footer">
            {navigation.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
            <a
              href="#data-privacy"
              onClick={() => {
                const disclosure = document.getElementById('data-privacy');
                if (disclosure instanceof HTMLDetailsElement) disclosure.open = true;
              }}
            >
              Data and privacy
            </a>
            <SignInLink>Sign in</SignInLink>
          </nav>
          <p>Connecting Uganda’s growers and buyers.</p>
        </div>
      </footer>
    </div>
  );
}
