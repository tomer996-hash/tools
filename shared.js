/* קוד קטן לדף הכלים: התאמה לטלגרם ופתיחה ישירה של לשונית מהבוט.
   הכל רץ בדפדפן. שום מידע לא נשלח לשרת. */
(function () {
  // בתוך טלגרם: מסך מלא, ושורה קטנה שמאפשרת לפתוח בדפדפן כדי לשמור קבצים
  var tg = window.Telegram && window.Telegram.WebApp;
  if (tg && tg.initData) {
    try { tg.ready(); tg.expand(); } catch (e) {}
    var bar = document.createElement('div');
    bar.style.cssText = 'display:flex;gap:10px;align-items:center;justify-content:space-between;flex-wrap:wrap;padding:10px max(4vw,12px);background:#fff4d6;color:#4a3500;font:500 14px Heebo,Arial,sans-serif';
    var t = document.createElement('span');
    t.textContent = 'בתוך טלגרם שמירת קבצים לא תמיד עובדת. בדפדפן זה עובד בטוח.';
    var b = document.createElement('button');
    b.textContent = 'לפתוח בדפדפן';
    b.style.cssText = 'min-height:40px;padding:0 14px;border-radius:10px;border:0;background:#0b1f4b;color:#fff;font:600 14px Heebo,Arial,sans-serif;cursor:pointer';
    b.onclick = function () { try { tg.openLink(location.href); } catch (e) { location.href = location.href; } };
    bar.appendChild(t); bar.appendChild(b);
    document.body.insertBefore(bar, document.body.firstChild);
  }

  // #qr או #sign וכו׳ פותחים לשונית. #d=... ממלא את מחולל ה QR (התוכן אחרי # לא עובר לשום שרת)
  var h = location.hash.slice(1), d = '';
  if (/^d=/.test(h)) { try { d = decodeURIComponent(h.slice(2)); } catch (e) {} h = 'qr'; }
  var tab = h && document.querySelector('.tabs button[data-tab="' + h.replace(/[^a-z]/g, '') + '"]');
  if (tab) tab.click();
  if (d) {
    var isUrl = /^(https?:\/\/|www\.)\S+$/i.test(d.trim());
    var field = document.getElementById(isUrl ? 'url' : 'txt');
    var chip = document.querySelector('#types [data-t="' + (isUrl ? 'url' : 'text') + '"]');
    if (field && chip) {
      field.value = d.trim();
      chip.click();
      field.dispatchEvent(new Event('input', { bubbles: true }));
    }
    try { history.replaceState(null, '', location.pathname + '#qr'); } catch (e) {}
  }
})();
