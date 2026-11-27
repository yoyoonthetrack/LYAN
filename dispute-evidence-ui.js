(function (root) {
    'use strict';

    var LIMITS = {
        maxBytes: 8 * 1024 * 1024,
        maxFiles: 4,
        signedTtlSeconds: 120,
        types: ['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
    };

    function validateSelection(file, existingCount) {
        var count = Number(existingCount || 0);
        if (count >= LIMITS.maxFiles) {
            return { ok: false, error: 'Quatre justificatifs maximum pour ce litige.' };
        }
        if (!file) return { ok: false, error: 'Choisissez un fichier.' };
        var type = String(file.type || '');
        if (LIMITS.types.indexOf(type) === -1) {
            return { ok: false, error: 'Format accepté : JPEG, PNG, WebP ou PDF.' };
        }
        var size = Number(file.size);
        if (!Number.isFinite(size) || size <= 0 || size > LIMITS.maxBytes) {
            return { ok: false, error: 'Ce fichier dépasse 8 Mo.' };
        }
        return { ok: true };
    }

    function readBase64(file) {
        return new Promise(function (resolve, reject) {
            var reader = new FileReader();
            reader.onerror = function () { reject(new Error('lecture')); };
            reader.onload = function () {
                var value = String(reader.result || '');
                var comma = value.indexOf(',');
                resolve(comma >= 0 ? value.slice(comma + 1) : value);
            };
            reader.readAsDataURL(file);
        });
    }

    function mount(host, options) {
        if (!host) return;
        var opts = options || {};
        var existing = Number(opts.existingCount || 0);
        var pending = null;
        var previewUrl = '';
        host.replaceChildren();
        host.setAttribute('data-dispute-evidence-root', '1');

        var button = document.createElement('button');
        button.type = 'button';
        button.className = 'btn btn-outline';
        button.textContent = 'Ajouter un justificatif';
        button.style.minHeight = '44px';

        var input = document.createElement('input');
        input.type = 'file';
        input.accept = 'image/jpeg,image/png,image/webp,application/pdf,.jpg,.jpeg,.png,.webp,.pdf';
        input.hidden = true;
        input.setAttribute('aria-label', 'Choisir un justificatif');

        var preview = document.createElement('div');
        preview.hidden = true;
        preview.style.marginTop = '8px';

        var error = document.createElement('p');
        error.setAttribute('role', 'alert');
        error.style.margin = '8px 0 0';
        error.style.color = '#9F2D2D';
        error.hidden = true;

        var actions = document.createElement('div');
        actions.hidden = true;
        actions.style.display = 'flex';
        actions.style.gap = '8px';
        actions.style.marginTop = '8px';

        var remove = document.createElement('button');
        remove.type = 'button';
        remove.className = 'btn btn-outline';
        remove.textContent = 'Retirer';
        remove.style.minHeight = '44px';

        var send = document.createElement('button');
        send.type = 'button';
        send.className = 'btn btn-primary';
        send.textContent = 'Envoyer le justificatif';
        send.style.minHeight = '44px';

        function showError(message) {
            error.textContent = message || 'Le justificatif n’a pas pu être envoyé.';
            error.hidden = !error.textContent;
        }

        function clearPending() {
            pending = null;
            if (previewUrl) URL.revokeObjectURL(previewUrl);
            previewUrl = '';
            preview.replaceChildren();
            preview.hidden = true;
            actions.hidden = true;
            input.value = '';
        }

        button.addEventListener('click', function () {
            showError('');
            input.click();
        });
        input.addEventListener('change', function () {
            var file = input.files && input.files[0];
            var check = validateSelection(file, existing);
            if (!check.ok) {
                clearPending();
                showError(check.error);
                return;
            }
            showError('');
            pending = file;
            preview.replaceChildren();
            if (String(file.type).indexOf('image/') === 0) {
                var img = document.createElement('img');
                previewUrl = URL.createObjectURL(file);
                img.src = previewUrl;
                img.alt = file.name || 'Aperçu du justificatif';
                img.style.maxWidth = '160px';
                img.style.maxHeight = '160px';
                img.style.borderRadius = '8px';
                preview.appendChild(img);
            } else {
                var name = document.createElement('p');
                name.textContent = file.name || 'Document PDF';
                preview.appendChild(name);
            }
            preview.hidden = false;
            actions.hidden = false;
        });
        remove.addEventListener('click', function () {
            clearPending();
            showError('');
        });
        send.addEventListener('click', function () {
            if (!pending || typeof opts.send !== 'function') return;
            var file = pending;
            var check = validateSelection(file, existing);
            if (!check.ok) {
                showError(check.error);
                return;
            }
            send.disabled = true;
            readBase64(file).then(function (content) {
                return opts.send({
                    file_name: file.name || 'justificatif',
                    file_type: file.type,
                    file_size_bytes: file.size,
                    content_base64: content
                });
            }).then(function (result) {
                send.disabled = false;
                if (!result || result.error) {
                    var message = result && result.error && result.error.message;
                    showError(message || 'Le justificatif n’a pas pu être envoyé.');
                    return;
                }
                existing += 1;
                clearPending();
                var done = document.createElement('p');
                done.textContent = 'Justificatif enregistré.';
                preview.hidden = false;
                preview.appendChild(done);
            }).catch(function () {
                send.disabled = false;
                showError('Le justificatif n’a pas pu être envoyé.');
            });
        });

        actions.appendChild(remove);
        actions.appendChild(send);
        host.appendChild(button);
        host.appendChild(input);
        host.appendChild(preview);
        host.appendChild(actions);
        host.appendChild(error);
    }

    var api = { LIMITS: LIMITS, validateSelection: validateSelection, mount: mount };
    root.LYANN_DISPUTE_EVIDENCE = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
