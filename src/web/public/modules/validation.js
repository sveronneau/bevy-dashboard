// Accessible aria-invalid, aria-describedby & focusable error summary helpers (MWG / WCAG 2.2 AA)
let helpIdCounter = 0;

function appendDescribedBy(control, token) {
  if (!control || !token) return;
  const existing = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter(Boolean);
  if (!existing.includes(token)) {
    existing.push(token);
    control.setAttribute('aria-describedby', existing.join(' '));
  }
}

function removeDescribedBy(control, token) {
  if (!control || !token) return;
  const next = (control.getAttribute('aria-describedby') || '').split(/\s+/).filter((t) => t && t !== token);
  if (next.length > 0) control.setAttribute('aria-describedby', next.join(' '));
  else control.removeAttribute('aria-describedby');
}

export function clearErrorSummary(form) {
  if (!form) return;
  const prev = form.querySelector('.error-summary');
  if (prev) prev.remove();
}

export function setFieldError(control, message) {
  if (!control || !control.id) return;
  const errId = `${control.id}-inline-error`;
  let errEl = document.getElementById(errId);
  if (!message) {
    if (errEl) errEl.remove();
    removeDescribedBy(control, errId);
    return;
  }
  if (!errEl) {
    errEl = document.createElement('p');
    errEl.id = errId;
    errEl.className = 'field-error';
    const field = control.closest('.field') || control.parentElement;
    if (field) field.appendChild(errEl);
  }
  errEl.textContent = message;
  control.setAttribute('aria-invalid', 'true');
  appendDescribedBy(control, errId);
}

export function renderErrorSummary(form, items, headingText = 'Please fix the following issues:') {
  if (!form) return;
  clearErrorSummary(form);
  if (!Array.isArray(items) || items.length === 0) return;

  const box = document.createElement('div');
  box.className = 'error-summary';
  box.setAttribute('role', 'alert');
  box.setAttribute('tabindex', '-1');

  const heading = document.createElement('h3');
  heading.textContent = headingText;
  box.appendChild(heading);

  const list = document.createElement('ul');
  for (const item of items) {
    const li = document.createElement('li');
    if (item.fieldId) {
      const link = document.createElement('a');
      link.href = `#${item.fieldId}`;
      link.textContent = item.message;
      link.addEventListener('click', (e) => {
        e.preventDefault();
        const target = document.getElementById(item.fieldId);
        if (target && typeof target.focus === 'function') target.focus();
      });
      li.appendChild(link);
    } else {
      li.textContent = item.message;
    }
    list.appendChild(li);
  }
  box.appendChild(list);
  form.insertBefore(box, form.firstChild);
  box.focus();
}

export function initAccessibleValidation(root = document) {
  const supportsUserInvalid =
    typeof CSS !== 'undefined' &&
    typeof CSS.supports === 'function' &&
    CSS.supports('selector(:user-invalid)');
  const dirtyControls = new WeakSet();
  const flaggedControls = new WeakSet();

  const wireFieldHelp = (el) => {
    const field = el.closest('.field');
    if (!field) return;
    const help = field.querySelector('.help-text');
    if (!help) return;
    if (!help.id) {
      helpIdCounter += 1;
      help.id = `field-help-${helpIdCounter}`;
    }
    appendDescribedBy(el, help.id);
  };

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
      if (el.validationMessage) {
        setFieldError(el, el.validationMessage);
      }
    } else if (flaggedControls.has(el) || el.getAttribute('aria-invalid') !== 'true') {
      el.setAttribute('aria-invalid', 'false');
      flaggedControls.delete(el);
      setFieldError(el, '');
    }
  };

  root.querySelectorAll('input, select, textarea').forEach((el) => {
    if (!el.hasAttribute('aria-invalid')) {
      el.setAttribute('aria-invalid', 'false');
    }
    wireFieldHelp(el);
  });

  // Wire focusable error summaries on key multi-field forms on submit
  root.querySelectorAll('form[data-error-summary="true"]').forEach((form) => {
    form.addEventListener(
      'submit',
      (e) => {
        clearErrorSummary(form);
        const invalidItems = [];
        for (const el of Array.from(form.elements)) {
          if (!el || typeof el.matches !== 'function' || !el.matches('input, select, textarea')) continue;
          if (el.validity && !el.validity.valid) {
            dirtyControls.add(el);
            syncAriaInvalid(el);
            const labelEl = el.id ? form.querySelector(`label[for="${el.id}"]`) : null;
            const fieldLabel = labelEl ? labelEl.textContent.trim() : (el.name || el.id || 'Field');
            invalidItems.push({ fieldId: el.id || '', message: `${fieldLabel}: ${el.validationMessage}` });
          }
        }
        if (invalidItems.length > 0) {
          e.preventDefault();
          e.stopImmediatePropagation();
          renderErrorSummary(form, invalidItems);
        }
      },
      true,
    );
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
      const form = e.target;
      clearErrorSummary(form);
      const elements = form && form.elements ? Array.from(form.elements) : [];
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
