import { GlobalRegistrator } from '@happy-dom/global-registrator'

// Registers window/document and the other browser globals React needs, before any
// component module under test is evaluated (this module is imported first).
GlobalRegistrator.register({ url: 'http://localhost:3000/' })

const globals = globalThis as Record<string, unknown>
globals.IS_REACT_ACT_ENVIRONMENT = true

if (typeof globalThis.ResizeObserver !== 'function') {
  class ResizeObserverStub {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  globals.ResizeObserver = ResizeObserverStub
}

if (typeof window.matchMedia !== 'function') {
  window.matchMedia = (query: string) =>
    ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: () => {},
      removeEventListener: () => {},
      addListener: () => {},
      removeListener: () => {},
      dispatchEvent: () => false,
    }) as MediaQueryList
}

if (typeof Element !== 'undefined') {
  if (typeof Element.prototype.getAnimations !== 'function') {
    Element.prototype.getAnimations = () => []
  }
  if (typeof Element.prototype.animate !== 'function') {
    Element.prototype.animate = () =>
      ({
        cancel: () => {},
        finish: () => {},
        playState: 'finished',
        onfinish: null,
      }) as unknown as Animation
  }
  if (typeof Element.prototype.scrollIntoView !== 'function') {
    Element.prototype.scrollIntoView = () => {}
  }
}

/*
 * How a DOM node prints in a failing `expect`. Bun prints the received value in full, and for a happy-dom node
 * that walks the whole window and document: a dialog came out as a 320 MB string and took 1.4s here, longer on
 * CI. `waitFor(() => expect(el).toBeNull())` builds that message on every retry while the element is still
 * there, so one wait could pass the 5s test timeout on a slower machine. A node prints as its HTML instead,
 * cut at 600 characters.
 */
const NODE_PRINT_MAX = 600

export function describeNode(node: Node): string {
  if (node instanceof Element) {
    const html = node.outerHTML
    return html.length > NODE_PRINT_MAX ? `${html.slice(0, NODE_PRINT_MAX)}… (${html.length} chars)` : html
  }
  if (node.nodeType === Node.DOCUMENT_NODE) return '#document'
  return `${node.nodeName} ${JSON.stringify((node.textContent ?? '').slice(0, 80))}`
}

if (typeof Node !== 'undefined') {
  Object.defineProperty(Node.prototype, Bun.inspect.custom, {
    configurable: true,
    value(this: Node) {
      return describeNode(this)
    },
  })
}
