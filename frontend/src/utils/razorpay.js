// Lazily loads Razorpay Checkout.js only when a payment is actually
// started. The script was never included anywhere in the app, so
// window.Razorpay was always undefined and every Razorpay button failed
// with "SDK not loaded". Loading on demand keeps other pages fast and
// CSP only needs the one script origin allowed (see server.js).
let loadPromise = null;

export const loadRazorpayCheckout = () => {
  if (typeof window === 'undefined') return Promise.resolve(false);
  if (window.Razorpay) return Promise.resolve(true);
  if (!loadPromise) {
    loadPromise = new Promise((resolve) => {
      const script = document.createElement('script');
      script.src = 'https://checkout.razorpay.com/v1/checkout.js';
      script.async = true;
      script.onload = () => resolve(!!window.Razorpay);
      script.onerror = () => {
        loadPromise = null;
        resolve(false);
      };
      document.body.appendChild(script);
    });
  }
  return loadPromise;
};

export default loadRazorpayCheckout;
