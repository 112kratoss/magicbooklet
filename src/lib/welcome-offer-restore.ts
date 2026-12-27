/**
 * The half of the welcome offer (`src/lib/welcome-offer.ts`) that the root layout, a server
 * component, draws: where a browser keeps the last answer, and the inline script that puts its
 * figure on the root element before the page draws. The top bar is drawn ahead of time on most
 * pages, so without it every page would open on `WELCOME_OFFER_OPENING_CREDITS` and then change.
 * Free of React, as a server component's import must be of the client's hooks.
 */

/** The last answer kept in this browser: `{"credits":60,"at":1798000000000}`, `credits` null for no offer. */
export const WELCOME_OFFER_STORAGE_KEY = 'magicbooklet.welcome-offer.v1';

/** The root element's property `.welcome-offer-figure` draws its figure from, as a CSS string (`'"60"'`). */
export const WELCOME_OFFER_FIGURE_PROPERTY = '--welcome-offer-credits';

/** The root element's `data-welcome-offer` while signing up gives no credits: `globals.css` hides `.welcome-offer-only`. */
export const WELCOME_OFFER_OFF = 'off';

/** Inline in the server's HTML, ahead of the page: the answer kept in this browser, on the root element. */
export const WELCOME_OFFER_RESTORE = `try{var o=JSON.parse(localStorage.getItem(${JSON.stringify(WELCOME_OFFER_STORAGE_KEY)}));if(o){var r=document.documentElement;if(o.credits===null)r.dataset.welcomeOffer=${JSON.stringify(WELCOME_OFFER_OFF)};else if(Number.isSafeInteger(o.credits)&&o.credits>0)r.style.setProperty(${JSON.stringify(WELCOME_OFFER_FIGURE_PROPERTY)},'"'+o.credits+'"')}}catch(e){}`;
