document.getElementById('mailChoice').addEventListener('click', async (e) => {
    const button = e.target.closest('button[data-choice]');
    if (!button)
        return;
    const status = e.currentTarget.querySelector('output');
    try {
        const { data } = await window.LYANN_API_CLIENT.getSession();
        const consent = button.dataset.choice === 'yes';
        const response = await window.lyannBackendFetch('/v1/marketing/preference', {
            method: 'POST', headers: { Authorization: 'Bearer ' + data.session.access_token, 'Content-Type': 'application/json' },
            body: JSON.stringify({ consent })
        });
        if (!response.ok)
            throw Error();
        status.textContent = consent ? 'Abonnement confirmé.' : 'Désabonnement confirmé.';
    }
    catch {
        status.textContent = 'Modification impossible. Réessaie plus tard.';
    }
});
