// Funciones reutilizables de presentación y formato.
export function getInitials(fullName, email) {
    if (fullName && fullName.trim() !== '') {
        const parts = fullName.trim().split(/\s+/);
        if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
        return parts[0].substring(0, Math.min(2, parts[0].length)).toUpperCase();
    }
    if (email && email.length > 0) return email.substring(0, 2).toUpperCase();
    return 'U';
}

export function pluralizarEmpaque(cantidad, tipoEmpaque) {
    const qty = parseInt(cantidad) || 1;
    let emp = (tipoEmpaque || 'CAJA').toUpperCase().trim();
    if (qty > 1) {
        if (/[AEIOU]$/.test(emp)) emp += 'S';
        else if (emp.endsWith('Z')) emp = emp.slice(0, -1) + 'CES';
        else emp += 'ES';
    }
    return `${qty} ${emp}`;
}

export function formatGoogleMapsUrl(location) {
    if (!location || location.trim() === '') return '';
    const loc = location.trim();
    if (loc.startsWith('http')) return loc;
    if (loc.includes(',')) {
        const parts = loc.split(',');
        if (parts.length === 2) {
            return `https://www.google.com/maps/search/?api=1&query=${parts[0].trim()},${parts[1].trim()}`;
        }
    }
    return loc;
}
