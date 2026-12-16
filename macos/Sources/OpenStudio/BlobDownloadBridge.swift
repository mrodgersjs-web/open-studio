import WebKit
import OpenStudioCore

/// WKWebView cannot download `blob:` or `data:` URLs on its own. This script intercepts
/// clicks on `<a download href="blob:...">` (the way web apps save generated files), reads the
/// bytes in the page and posts them to native code, which writes them into ~/Movies/OpenStudio.
enum BlobDownloadBridge {
    static let handlerName = "openstudioBlob"

    static let script = """
    (function () {
      if (window.__openstudioBlobBridge) return;
      window.__openstudioBlobBridge = true;
      function toBase64(buf) {
        var bytes = new Uint8Array(buf), chunk = 0x8000, out = '';
        for (var i = 0; i < bytes.length; i += chunk) {
          out += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
        }
        return btoa(out);
      }
      function send(href, name) {
        fetch(href).then(function (r) { return r.blob(); }).then(function (blob) {
          return blob.arrayBuffer().then(function (buf) {
            window.webkit.messageHandlers.\(handlerName).postMessage({
              name: name || '', mime: blob.type || '', data: toBase64(buf)
            });
          });
        }).catch(function (e) {
          window.webkit.messageHandlers.\(handlerName).postMessage({ error: String(e) });
        });
      }
      document.addEventListener('click', function (ev) {
        var a = ev.target && ev.target.closest ? ev.target.closest('a[href]') : null;
        if (!a) return;
        var href = a.href || '';
        if (!(href.indexOf('blob:') === 0 || href.indexOf('data:') === 0)) return;
        if (!a.hasAttribute('download')) return;
        ev.preventDefault(); ev.stopPropagation();
        send(href, a.getAttribute('download'));
      }, true);
    })();
    """

    @MainActor static func install(in controller: WKUserContentController, handler: WKScriptMessageHandler) {
        let user = WKUserScript(source: script, injectionTime: .atDocumentStart, forMainFrameOnly: false)
        controller.addUserScript(user)
        controller.add(handler, name: handlerName)
    }
}
