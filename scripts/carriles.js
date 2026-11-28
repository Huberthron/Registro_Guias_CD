export function normalizarCarril(value) {
    const raw = String(value ?? '').trim();
    if (!raw) return '';

    const compact = raw
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toUpperCase()
        .replace(/[^A-Z0-9]/g, '');
    const numero = compact.replace(/^(?:(?:CARRIL|PUERTA|C)+)/, '');

    return /^\d+$/.test(numero)
        ? `CARRIL - ${Number(numero)}`
        : raw;
}

export function etiquetaCarril(value) {
    const carril = normalizarCarril(value);
    const match = carril.match(/^CARRIL\s*-\s*(\d+)$/i);
    return match ? `CARRIL ${Number(match[1])}` : carril;
}

export function variantesCarril(value) {
    const carril = normalizarCarril(value);
    const match = carril.match(/^CARRIL\s*-\s*(\d+)$/i);
    if (!match) return [...new Set([String(value ?? '').trim(), carril].filter(Boolean))];

    const numero = Number(match[1]);
    return [...new Set([
        String(value ?? '').trim(),
        carril,
        `CARRIL ${numero}`,
        `CARRIL-${numero}`,
        `C${numero}`,
        `C ${numero}`,
        `CARRIL C${numero}`,
        `CARRIL CARRIL ${numero}`,
        `PUERTA${numero}`,
        `PUERTA ${numero}`
    ].filter(Boolean))];
}
