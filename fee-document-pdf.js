(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_FEE_DOCUMENT_PDF = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    const titles = {
        customer_fee: 'Facture des frais LYANN',
        provider_commission: 'Facture de commission LYANN',
        credit_customer_fee: 'Avoir sur les frais LYANN',
        credit_provider_commission: 'Avoir sur la commission LYANN'
    };

    function pdfEscape(value) {
        const extra = { 'é': 0xE9, 'è': 0xE8, 'ê': 0xEA, 'ë': 0xEB, 'à': 0xE0, 'â': 0xE2, 'ù': 0xF9, 'û': 0xFB, 'ô': 0xF4, 'î': 0xEE, 'ï': 0xEF, 'ç': 0xE7, 'É': 0xC9, 'È': 0xC8, 'À': 0xC0, '’': 0x92, '—': 0x97 };
        let out = '';
        for (const ch of String(value == null ? '' : value)) {
            if (ch === '\\' || ch === '(' || ch === ')') { out += '\\' + ch; continue; }
            const code = ch.codePointAt(0);
            if (code >= 32 && code <= 126) { out += ch; continue; }
            if (extra[ch]) out += '\\' + extra[ch].toString(8).padStart(3, '0');
            else out += '?';
        }
        return out;
    }

    function euros(cents) {
        const n = Number(cents);
        if (!Number.isSafeInteger(n)) return 'Montant indisponible';
        return (n / 100).toFixed(2).replace('.', ',') + ' EUR';
    }

    function vatLine(doc) {
        if (doc && doc.tax_regime === 'FRANCHISE_EN_BASE') {
            return doc.vat_mention || 'TVA non applicable, franchise en base. Ce n’est pas un taux de TVA à 0 %.';
        }
        if (!doc || doc.vat_rate_ppm == null || doc.vat_cents == null) {
            return 'TVA : taux non validé par l’expert-comptable. Aucune TVA n’est calculée.';
        }
        return 'TVA : ' + (doc.vat_rate_ppm / 10000).toFixed(2).replace('.', ',') + ' % — ' + euros(doc.vat_cents);
    }

    function linesFor(doc) {
        const issuer = doc.issuer || {};
        const territory = doc && doc.territory;
        const lines = [
            'DOCUMENT DE TEST — SANS VALEUR COMPTABLE',
            titles[doc.kind] || 'Document LYANN',
            doc.number || '',
            'Émetteur : ' + (issuer.name || 'YOYOOTT') + ', ' + (issuer.legal_form || 'SASU'),
            issuer.address || '34 avenue des Champs-Élysées, 75008 Paris, France',
            'SIREN ' + (issuer.siren || '914 471 040') + ' — SIRET ' + (issuer.siret || '914 471 040 00016'),
            'Médiateur : CM2C, 49 rue de Ponthieu, 75008 Paris, www.cm2c.net',
            'Montant enregistré : ' + euros(doc.amount_cents),
            'Version tarifaire : ' + (doc.fee_policy_version || ''),
            vatLine(doc)
        ];
        if (doc && doc.tax_regime === 'FRANCHISE_EN_BASE') {
            lines.push('Régime conservé pour cette opération : franchise en base. Ce n’est pas un taux de TVA à 0 %.');
        }
        lines.push('Territoire : ' + (territory || 'non renseigné'));
        if (territory === 'guyane' || territory === 'saint-martin') {
            lines.push('Règle territoriale non confirmée. En attente de validation comptable.');
        }
        lines.push('Facturation électronique non émise.');
        lines.push('Transaction de test. Ce document n’a pas de valeur comptable.');
        return lines;
    }

    function renderFeeDocumentPdf(doc) {
        const commands = ['BT', '/F1 11 Tf', '48 780 Td', '16 TL'];
        linesFor(doc).forEach((line, index) => {
            if (index === 0) commands.push('(' + pdfEscape(line) + ') Tj');
            else commands.push('T* (' + pdfEscape(line) + ') Tj');
        });
        commands.push('ET');
        const stream = commands.join('\n');
        const objects = [
            '<< /Type /Catalog /Pages 2 0 R >>',
            '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
            '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
            '<< /Length ' + stream.length + ' >>\nstream\n' + stream + '\nendstream',
            '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
        ];
        let body = '%PDF-1.4\n';
        const offsets = [0];
        objects.forEach((object, index) => {
            offsets.push(body.length);
            body += (index + 1) + ' 0 obj\n' + object + '\nendobj\n';
        });
        const xref = body.length;
        body += 'xref\n0 ' + (objects.length + 1) + '\n';
        body += '0000000000 65535 f \n';
        offsets.slice(1).forEach((offset) => {
            body += String(offset).padStart(10, '0') + ' 00000 n \n';
        });
        body += 'trailer << /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
        return new TextEncoder().encode(body);
    }

    function downloadFeeDocument(doc) {
        const bytes = renderFeeDocumentPdf(doc);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = (doc.number || 'document-test') + '.pdf';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    return { renderFeeDocumentPdf, downloadFeeDocument, linesFor };
});
