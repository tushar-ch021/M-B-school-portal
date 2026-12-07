/**
 * Native Browser Print Utility (React 19 Compatible)
 * Prints any DOM element inside a temporary hidden iframe without external package dependencies.
 *
 * Uses DOM node cloning and active-tag/attribute sanitization instead of HTML string interpolation.
 */
const ALLOWED_MARGIN_RE = /^[0-9]+(?:\.[0-9]+)?(?:mm|cm|in|px|pt)$/i;

const sanitizeClonedSubtree = (rootNode) => {
  if (!rootNode || rootNode.nodeType !== Node.ELEMENT_NODE) return;

  const blockedTags = rootNode.querySelectorAll('script, iframe, object, embed, base, meta');
  blockedTags.forEach((node) => node.remove());

  const elements = [rootNode, ...Array.from(rootNode.querySelectorAll('*'))];
  elements.forEach((el) => {
    Array.from(el.attributes).forEach((attr) => {
      const name = attr.name.toLowerCase();
      const val = (attr.value || '').trim().toLowerCase();
      if (name.startsWith('on')) {
        el.removeAttribute(attr.name);
      } else if (
        (name === 'href' || name === 'src' || name === 'xlink:href' || name === 'action' || name === 'formaction') &&
        (val.startsWith('javascript:') || val.startsWith('vbscript:') || val.startsWith('data:text/html'))
      ) {
        el.removeAttribute(attr.name);
      }
    });
  });
};

export const printElement = (element, title = 'Print Document', options = {}) => {
  if (!element) {
    console.warn('printElement: Target element is null or unmounted');
    return;
  }

  const safeTitle = String(title || 'Print Document');
  const isLandscape = Boolean(options.landscape);
  const rawMargin = typeof options.margin === 'string' ? options.margin.trim() : '';
  const pageMargin = ALLOWED_MARGIN_RE.test(rawMargin)
    ? rawMargin
    : (isLandscape ? '3mm' : '5mm');

  // Create temporary hidden printing iframe
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  iframe.style.opacity = '0';
  iframe.title = safeTitle;

  document.body.appendChild(iframe);

  const iframeDoc = iframe.contentWindow.document;

  const waitForStylesAndFonts = async () => {
    const iframeWindow = iframe.contentWindow;
    const iframeDocument = iframeWindow.document;

    // 1. Collect all stylesheet <link> elements in the iframe and wait for each to load
    const stylesheetLinks = Array.from(iframeDocument.querySelectorAll('link[rel="stylesheet"]'));
    const stylesheetLoadPromises = stylesheetLinks.map((link) => {
      return new Promise((resolve) => {
        link.addEventListener('load', resolve, { once: true });
        link.addEventListener('error', resolve, { once: true });
        if (link.sheet) resolve();
      });
    });
    await Promise.all(stylesheetLoadPromises);

    // 2. Wait for fonts to be ready (if supported)
    if (iframeDocument.fonts && iframeDocument.fonts.ready) {
      try {
        await iframeDocument.fonts.ready;
      } catch (e) {
        // Non-critical, proceed to print
      }
    }

    // 3. Wait for images to decode if any
    const images = Array.from(iframeDocument.getElementsByTagName('img'));
    const imagePromises = images.map((img) => {
      if (img.complete) return Promise.resolve();
      return new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      });
    });
    await Promise.all(imagePromises);

    // 4. Small final settle delay to ensure browser layout is fully computed
    await new Promise((r) => setTimeout(r, 150));
  };

  let printTriggered = false;
  const triggerIframePrint = async () => {
    if (printTriggered) return;
    printTriggered = true;
    try {
      await waitForStylesAndFonts();
      iframe.contentWindow.focus();
      iframe.contentWindow.print();
    } catch (e) {
      console.error('Failed to trigger browser print dialog:', e);
    } finally {
      setTimeout(() => {
        if (document.body.contains(iframe)) {
          document.body.removeChild(iframe);
        }
      }, 3000);
    }
  };

  iframe.addEventListener('load', triggerIframePrint, { once: true });

  // Write static empty document shell with zero interpolated data
  iframeDoc.open();
  iframeDoc.write('<!DOCTYPE html><html><head><meta charset="utf-8" /></head><body><div class="print-wrapper"></div></body></html>');
  iframeDoc.close();

  // Safely assign title via DOM property and clone stylesheets/target node
  iframeDoc.title = safeTitle;

  const headStyleNodes = Array.from(document.querySelectorAll('style, link[rel="stylesheet"]'));
  headStyleNodes.forEach((node) => {
    iframeDoc.head.appendChild(iframeDoc.importNode(node, true));
  });

  const printStyleEl = iframeDoc.createElement('style');
  printStyleEl.textContent = `
    @media print {
      @page {
        size: ${isLandscape ? 'landscape' : 'auto'};
        margin: ${pageMargin};
      }
      html, body {
        background: #ffffff !important;
        margin: 0 !important;
        padding: 0 !important;
        width: 100% !important;
        height: 100% !important;
        -webkit-print-color-adjust: exact !important;
        print-color-adjust: exact !important;
      }
      .print-wrapper {
        display: block !important;
        width: 100% !important;
        height: auto !important;
        box-sizing: border-box !important;
      }
      .identity-card-container {
        width: 324px !important;
        height: 516px !important;
        min-width: 324px !important;
        min-height: 516px !important;
        max-width: 324px !important;
        max-height: 516px !important;
        box-shadow: none !important;
        page-break-inside: avoid !important;
        break-inside: avoid !important;
      }
      .no-print { display: none !important; }
    }
    body {
      background: #ffffff;
      margin: 0;
      padding: 0;
    }
    .print-wrapper {
      display: flex;
      justify-content: center;
      align-items: center;
      width: 100%;
      min-height: 95vh;
    }
    .no-print { display: none !important; }
  `;
  iframeDoc.head.appendChild(printStyleEl);

  const wrapper = iframeDoc.body.querySelector('.print-wrapper');
  const clonedElement = iframeDoc.importNode(element, true);
  sanitizeClonedSubtree(clonedElement);
  wrapper.appendChild(clonedElement);

  // Fallback trigger in case iframeDoc.close() resolved synchronously before load listener fired
  setTimeout(() => {
    if (!printTriggered && iframeDoc.readyState === 'complete') {
      triggerIframePrint();
    }
  }, 50);
};

export default printElement;
