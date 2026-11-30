(function (root, factory) {
    const api = factory();
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
    root.LYANN_DAC7_STATEMENT_PDF = api;
})(typeof window !== 'undefined' ? window : globalThis, function () {
    'use strict';

    function euros(cents) {
        const n = Number(cents);
        if (!Number.isSafeInteger(n)) return '0,00 EUR';
        return (n / 100).toFixed(2).replace('.', ',') + ' EUR';
    }

    function quarterLines(title, block) {
        const lines = [title];
        ['q1', 'q2', 'q3', 'q4'].forEach((key, index) => {
            const row = block && block[key] ? block[key] : {};
            const tax = row.taxes_cents == null ? 'taxe non enregistrée' : ('taxe ' + euros(row.taxes_cents));
            lines.push('T' + (index + 1) + ' — contrepartie ' + euros(row.consideration_cents) + ' — commission ' + euros(row.fees_cents) + ' — ' + tax + ' — ' + (row.activities || 0) + ' opération' + ((row.activities || 0) > 1 ? 's' : ''));
        });
        return lines;
    }

    function linesFor(statement) {
        const year = statement && statement.year ? statement.year : '';
        return [
            'RELEVE ANNUEL ' + year + ' — NON TRANSMIS',
            'Ce relevé reprend les montants déjà enregistrés. Ce n’est pas une déclaration envoyée à l’administration.',
            'Partie déclarative (paiements Live uniquement)',
            ...quarterLines('Live', statement && statement.real),
            'Paiements de test, exclus de toute déclaration',
            ...quarterLines('Test', statement && statement.test),
            'Opérations dont le mode n’est pas identifié, tenues à part',
            ...quarterLines('Non classé', statement && statement.unidentified)
        ];
    }

    function pdfEscape(value) {
        const extra = { 'é': 0xE9, 'è': 0xE8, 'ê': 0xEA, 'à': 0xE0, 'ù': 0xF9, 'ô': 0xF4, 'ç': 0xE7, 'É': 0xC9, '’': 0x92, '—': 0x97 };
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

    function renderStatementPdf(statement) {
        const commands = ['BT', '/F1 10 Tf', '48 780 Td', '14 TL'];
        linesFor(statement).forEach((line, index) => {
            commands.push((index === 0 ? '' : 'T* ') + '(' + pdfEscape(line) + ') Tj');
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
        body += 'xref\n0 ' + (objects.length + 1) + '\n0000000000 65535 f \n';
        offsets.slice(1).forEach((offset) => { body += String(offset).padStart(10, '0') + ' 00000 n \n'; });
        body += 'trailer << /Size ' + (objects.length + 1) + ' /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF';
        return new TextEncoder().encode(body);
    }

    function downloadStatement(statement) {
        const bytes = renderStatementPdf(statement);
        const blob = new Blob([bytes], { type: 'application/pdf' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'releve-lyann-' + (statement.year || 'annee') + '.pdf';
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 60000);
    }

    return { linesFor, renderStatementPdf, downloadStatement };
});
