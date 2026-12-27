/**
 * Razorpay's checkout, which checkout.js draws in a container of its own under <body> and keeps
 * there between opens: made inert with the page beneath a sheet (`useInertPageBeneath`'s `spare`),
 * a later checkout would take no press or key.
 */
export const isRazorpayCheckout = (element: HTMLElement): boolean => (
  Array.from(element.classList).some((name) => name.startsWith('razorpay'))
);
