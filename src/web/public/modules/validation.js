// Accessible aria-invalid <-> :user-invalid sync (Modern Web Guidance)
export function initAccessibleValidation(root = document) {
  const supportsUserInvalid =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('selector(:user-invalid)');
  const dirtyControls = new WeakSet();
  const flaggedControls = new WeakSet();

  const syncAriaInvalid = (el) => {
    if (!el || typeof el.matches !== 'function' || !el.matches('input, select, textarea')) {
      return;
    }
    const invalid = supportsUserInvalid
      ? el.matches(':user-invalid')
      : dirtyControls.has(el) && !el.validity.valid;
    if (!supportsUserInvalid) {
      el.classList.toggle('user-invalid-fallback', invalid);
    }
    if (invalid) {
      el.setAttribute('aria-invalid', 'true');
      flaggedControls.add(el);
    } else if (flaggedControls.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      flaggedControls.delete(el);
    }
  };

  root.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!el.hasAttribute('aria-invalid')) {
      el.setAttribute('aria-invalid', 'false');
    }
  });

  root.addEventListener(
    'blur',
    (e) => {
      if (e.target && typeof e.target.matches === 'function' && e.target.matches('input, select, textarea')) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  root.addEventListener('input', (e) => {
    if (e.target && e.target.hasAttribute && e.target.hasAttribute('aria-invalid')) {
      if (e.target.getAttribute('aria-invalid') === 'true' && e.target.validity && e.target.validity.valid) {
        flaggedControls.add(e.target);
      }
      syncAriaInvalid(e.target);
    }
  });
  root.addEventListener(
    'change',
    (e) => {
      if (e.target && typeof e.target.matches === 'function' && e.target.matches('input, select, textarea')) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  root.addEventListener(
    'invalid',
    (e) => {
      if (e.target) {
        dirtyControls.add(e.target);
        syncAriaInvalid(e.target);
      }
    },
    true,
  );
  root.addEventListener(
    'reset',
    (e) => {
      const elements = e.target && e.target.elements ? Array.from(e.target.elements) : [];
      setTimeout(() => {
        for (const el of elements) {
          dirtyControls.delete(el);
          el.classList.remove('user-invalid-fallback');
          syncAriaInvalid(el);
        }
      });
    },
    true,
  );
}
