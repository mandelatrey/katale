import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowDown,
  ArrowRight,
  ArrowUpRight,
  Menu,
  Pause,
  Play,
  Plus,
  Sprout,
  ShoppingBasket,
  Handshake,
  X,
} from 'lucide-react';
import { landingStory } from './story';
import { links } from './links';
import { CinematicLandscape } from './CinematicLandscape';
import LandingWhatsApp from './LandingWhatsApp';
import { SignInLink, WhatsAppLink } from './LandingLinks';
import { useLandingMotion, useLandingMotionPreference } from './useLandingMotion';
import '@fontsource-variable/inter-tight';
import '@fontsource-variable/inter';
import './landing.css';
// The public home page: what signed-out visitors see at "/". It needs no
// account or API. Ported from the agribridgedev repository's landing page;
// its sign-in buttons open this app's login at /login (see links.js).
const navigation = [
  { href: '#marketplace', label: 'Marketplace' },
  { href: '#how-it-works', label: 'WhatsApp' },
  { href: '#cooperatives', label: 'For cooperatives' },
];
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
  const rootRef = useRef(null);
  const heroRef = useRef(null);
  const {
    paused: motionPaused,
    reducedByDevice,
    toggle: toggleMotion,
  } = useLandingMotionPreference();
  // The app's global CSS centres #root and fixes it to the viewport height,
  // which suits the dashboard but would clip this long page. Undo that while
  // the landing page is on screen. This runs before the first paint and
  // before useLandingMotion measures the page, so the parallax starts from
  // the real layout.
  useLayoutEffect(() => {
    const html = document.documentElement;
    html.classList.add('lp-active');
    return () => html.classList.remove('lp-active');
  }, []);
  useLandingMotion(rootRef, motionPaused);
  const [menuOpen, setMenuOpen] = useState(false);
  const [heroScene, setHeroScene] = useState(0);
  const menuRef = useRef(null);
  function closeMenu() {
    setMenuOpen(false);
  }
  return (
    <div className={`landing-page${motionPaused ? ' lp-motion-paused' : ''}`} ref={rootRef}>
      <div className="lp-scroll-progress" aria-hidden="true" />
      <a className="skip-link" href="#landing-main">
        Skip to content
      </a>
      <div className="lp-opening">
        <header className="lp-header lp-width">
          <Link className="lp-wordmark" to="/" aria-label="Agribridge home">
            <Sprout size={34} strokeWidth={1.5} aria-hidden="true" />
            <span>Agribridge</span>
          </Link>
          <nav className="lp-desktop-nav" aria-label="About Agribridge">
            {navigation.map((item) => (
              <a key={item.href} href={item.href}>
                {item.label}
              </a>
            ))}
          </nav>
          <div className="lp-header-actions">
            <SignInLink className="lp-sign-in">Sign in</SignInLink>
            <SignInLink className="lp-button lp-header-cta">
              Buy produce
              <ArrowUpRight size={17} aria-hidden="true" />
            </SignInLink>
          </div>
          <button
            type="button"
            ref={menuRef}
            className="lp-menu-toggle"
            aria-expanded={menuOpen}
            aria-controls="landing-mobile-menu"
            onClick={() => setMenuOpen((value) => !value)}
          >
            {menuOpen ? <X size={22} /> : <Menu size={22} />}
            <span>Menu</span>
          </button>
        </header>
        <nav
          className="lp-mobile-menu lp-width"
          id="landing-mobile-menu"
          aria-label="Mobile introduction navigation"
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
              <ArrowRight size={17} />
            </a>
          ))}
          <SignInLink onClick={closeMenu}>
            Sign in
            <ArrowRight size={17} />
          </SignInLink>
        </nav>
        {!online && (
          <p className="lp-offline lp-width" role="status">
            You’re offline. You can explore this page; reconnect to sign in or message us.
          </p>
        )}
      </div>
      <main id="landing-main" tabIndex={-1}>
        <div className="lp-film-story">
          <section className="lp-hero" aria-labelledby="landing-title" ref={heroRef}>
            <div className="lp-hero-copy">
              {/* Every scene's text sits in the same grid cell, so the hero is
                  always as tall as the longest one and nothing below it moves
                  when the scene changes. Only the current scene is visible. */}
              <div className="lp-hero-story">
                {landingStory.map((item, index) => {
                  const current = index === heroScene;
                  const Heading = current ? 'h1' : 'p';
                  return (
                    <div
                      key={current ? `${item.id}-current` : item.id}
                      className={`lp-hero-slide${current ? ' is-current' : ''}`}
                      aria-hidden={current ? undefined : true}
                    >
                      <Heading
                        className="lp-hero-title"
                        id={current ? 'landing-title' : undefined}
                      >
                        {item.title}
                        <br />
                        <em>{item.emphasis}</em>
                      </Heading>
                      <p className="lp-intro">{item.description}</p>
                    </div>
                  );
                })}
              </div>
              <div className="lp-hero-actions">
                <SignInLink className="lp-button">
                  <ShoppingBasket size={20} />
                  Buy produce <ArrowUpRight size={19} />
                </SignInLink>
                <WhatsAppLink className="lp-button lp-hero-seller">
                  Sell produce <ArrowUpRight size={19} />
                </WhatsAppLink>
              </div>
              <p className="lp-hero-footnote">
                For the people who grow it. And the people who need it.
                <a href="#how-it-works" className="lp-hero-how">
                  See how it works <ArrowRight size={15} />
                </a>
              </p>
              <p className="lp-entry-note">
                {links.whatsappNumber
                  ? 'Sell produce opens a chat with Agribridge on WhatsApp. '
                  : ''}
                No payments are taken on this site.
              </p>
            </div>
            <CinematicLandscape
              paused={motionPaused}
              swipeArea={heroRef}
              onSceneChange={setHeroScene}
            />
            <div className="lp-hero-controls">
              <button
                className="lp-motion-toggle"
                aria-pressed={motionPaused}
                title={
                  reducedByDevice
                    ? 'Your device prefers less motion. You can choose to enable the slow camera movement here.'
                    : undefined
                }
                onClick={toggleMotion}
              >
                {motionPaused ? <Play size={15} /> : <Pause size={15} />}
                <span>
                  {reducedByDevice
                    ? 'Enable cinematic motion'
                    : motionPaused
                      ? 'Resume animations'
                      : 'Pause animations'}
                </span>
              </button>
              <a
                className="lp-scroll-cue"
                href="#how-it-works"
                aria-label="Discover how Agribridge works"
              >
                <ArrowDown size={25} />
              </a>
            </div>
          </section>
        </div>
        <div className="lp-principles">
          <div className="lp-width">
            <a href="#marketplace">
              <small>01</small>
              <span>Find produce. Find buyers.</span>
              <ArrowDown size={18} />
            </a>
            <a href="#how-it-works">
              <small>02</small>
              <span>Connect on WhatsApp</span>
              <ArrowDown size={18} />
            </a>
            <a href="#cooperatives">
              <small>03</small>
              <span>Agree. Collect. Grow.</span>
              <ArrowDown size={18} />
            </a>
          </div>
        </div>
        <section
          className="lp-marketplace lp-width lp-section"
          id="marketplace"
          aria-labelledby="marketplace-title"
        >
          <div className="lp-section-heading">
            <div>
              <p className="lp-section-label">A MARKET THAT CONNECTS BOTH SIDES</p>
              <h2 id="marketplace-title">
                Grown with care.
                <br />
                Bought with confidence.
              </h2>
            </div>
            <p>
              One place to discover produce, meet the people behind it and agree the next step
              together.
            </p>
          </div>
          <div className="lp-marketplace-grid">
            <div className="lp-marketplace-copy">
              <div className="lp-audience-story">
                <ShoppingBasket size={23} aria-hidden="true" />
                <div>
                  <h3>For buyers</h3>
                  <p>
                    Tell us the crop, quantity and delivery location you need. Sign in to follow
                    your orders, payments and statements in one place.
                  </p>
                  <SignInLink className="lp-text-link">
                    Sign in to buy <ArrowUpRight size={17} />
                  </SignInLink>
                </div>
              </div>
              <div className="lp-audience-story">
                <Sprout size={23} aria-hidden="true" />
                <div>
                  <h3>For farmers & cooperatives</h3>
                  <p>
                    Join on WhatsApp in a minute. Check market prices, find nearby markets and see
                    what Agribridge is buying, then agree quality, price and collection terms.
                  </p>
                  <WhatsAppLink className="lp-text-link">
                    Message us on WhatsApp <ArrowUpRight size={17} />
                  </WhatsAppLink>
                  <SignInLink className="lp-seller-workspace">
                    Sign in to your account <ArrowRight size={15} />
                  </SignInLink>
                </div>
              </div>
            </div>
            <div className="lp-market-browser" aria-label="Illustrative web marketplace preview">
              <div className="lp-market-browser-top">
                <span>
                  <Sprout size={20} /> Agribridge market
                </span>
                <small>Sample supply</small>
              </div>
              <h3>What are you sourcing?</h3>
              <p className="lp-market-browser-note">Illustrative listings · not live inventory</p>
              <div className="lp-market-supply">
                {[
                  {
                    crop: 'White maize',
                    place: 'Nakaseke',
                    quantity: '600 kg',
                    image: 'fields',
                  },
                  {
                    crop: 'Dry beans',
                    place: 'Mbale',
                    quantity: '400 kg',
                    image: 'market',
                  },
                  {
                    crop: 'Fresh cassava',
                    place: 'Jinja',
                    quantity: '250 kg',
                    image: 'harvest',
                  },
                ].map((item) => (
                  <SignInLink
                    key={item.crop}
                    aria-label={`Sign in to buy ${item.crop.toLowerCase()}`}
                  >
                    <img
                      src={`/images/agribridge-${item.image}-640.webp`}
                      width={72}
                      height={72}
                      loading="lazy"
                      alt=""
                    />
                    <span>
                      <strong>{item.crop}</strong>
                      <small>Sample grower · {item.place}</small>
                    </span>
                    <span className="lp-market-quantity">
                      {item.quantity}
                      <ArrowUpRight size={16} />
                    </span>
                  </SignInLink>
                ))}
              </div>
              <SignInLink className="lp-button lp-button-dark">
                Browse produce <ArrowRight size={17} />
              </SignInLink>
            </div>
          </div>
          <div className="lp-deal-path" aria-label="How a purchase moves forward">
            <span>
              <small>01</small> Find the right supply
            </span>
            <ArrowRight size={18} aria-hidden="true" />
            <span>
              <small>02</small> Send a purchase request
            </span>
            <ArrowRight size={18} aria-hidden="true" />
            <span>
              <small>03</small> Seller accepts the terms
            </span>
            <ArrowRight size={18} aria-hidden="true" />
            <span>
              <small>04</small> Arrange payment & collection
            </span>
          </div>
          <p className="lp-market-disclosure">
            <Handshake size={16} aria-hidden="true" /> A request is not a confirmed sale. Provider
            payments are planned; no checkout or transfer is active.
          </p>
        </section>
        <LandingWhatsApp />
        <section className="lp-cooperative" id="cooperatives" aria-labelledby="cooperative-title">
          <picture className="lp-cooperative-image" aria-hidden="true">
            <source media="(max-width: 760px)" srcSet="/images/agribridge-dawn-640.webp" />
            <img
              src="/images/agribridge-dawn-1536.webp"
              alt=""
              loading="lazy"
              width={1536}
              height={1024}
            />
          </picture>
          <div className="lp-width lp-section lp-cooperative-grid">
            <div className="lp-cooperative-intro">
              <p className="lp-section-label">FOR FARMERS, COOPERATIVES & PURCHASING TEAMS</p>
              <h2 id="cooperative-title">
                From individual farms
                <br />
                to a connected market.
              </h2>
              <p>
                Coordinate supply across growers, understand buyer requests and keep people informed
                as a harvest moves toward collection.
              </p>
              <SignInLink className="lp-button">
                Sign in for cooperative tools
                <ArrowUpRight size={18} />
              </SignInLink>
            </div>
            <ol className="lp-cooperative-list">
              <li>
                <span>01</span>
                <div>
                  <h3>Bring your growers together</h3>
                  <p>Keep each farmer network’s growers, contact person and crops in one place.</p>
                </div>
              </li>
              <li>
                <span>02</span>
                <div>
                  <h3>See harvests coming</h3>
                  <p>
                    Record when each network’s crops will be ready, so buying and collection can be
                    planned ahead.
                  </p>
                </div>
              </li>
              <li>
                <span>03</span>
                <div>
                  <h3>Keep orders and payments clear</h3>
                  <p>
                    Track transactions, payments and statements. Farmers can check theirs on
                    WhatsApp.
                  </p>
                </div>
              </li>
            </ol>
          </div>
        </section>
        <section className="lp-faq lp-width lp-section" aria-labelledby="faq-title">
          <div>
            <h2 id="faq-title">
              Good questions.
              <br />
              Clear answers.
            </h2>
            <p>A few things to know before you begin.</p>
          </div>
          <div className="lp-faq-list">
            <details>
              <summary>
                Can I buy and sell through Agribridge?
                <Plus size={21} />
              </summary>
              <p>
                Yes. Farmers join on WhatsApp, check prices and see what Agribridge is buying.
                Buyers and cooperative staff <SignInLink>sign in</SignInLink> to follow orders,
                payments and statements; the Agribridge team sets up those accounts. Agree quantity,
                quality, price and collection terms before an order is confirmed.
              </p>
            </details>
            <details>
              <summary>
                Can I message Agribridge on WhatsApp now?
                <Plus size={21} />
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
                <Plus size={21} />
              </summary>
              <p>
                Not yet. Please type your messages in English for now. Voice notes and Luganda are
                planned.
              </p>
            </details>
            <details>
              <summary>
                Who buys my produce, and how would I get paid?
                <Plus size={21} />
              </summary>
              <p>
                Agribridge and the buyers we work with. We help agree quantity, quality and
                collection terms; a request is not a confirmed sale. Payments are made directly, not
                on this site, and farmers can check their payments on WhatsApp.
              </p>
            </details>
            <details id="data-privacy">
              <summary>
                How is my information handled?
                <Plus size={21} />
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
          <div className="lp-width lp-closing-main">
            <h2 id="closing-title">
              Your next harvest.
              <br />
              Your next connection.
            </h2>
            <div>
              <div className="lp-closing-actions">
                <SignInLink className="lp-button lp-button-dark">
                  Buy produce <ArrowUpRight size={18} />
                </SignInLink>
                <WhatsAppLink className="lp-button lp-button-outline">
                  Sell produce <ArrowUpRight size={18} />
                </WhatsAppLink>
              </div>
              <SignInLink className="lp-closing-signin">
                Already have an account? Sign in
              </SignInLink>
            </div>
          </div>
          <footer className="lp-footer lp-width">
            <Link to="/" className="lp-wordmark">
              <Sprout size={32} strokeWidth={1.5} />
              <span>Agribridge</span>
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
                Data & privacy
              </a>
            </nav>
            <p>Connecting Uganda’s growers and buyers.</p>
          </footer>
        </section>
      </main>
    </div>
  );
}
