export function getTransporteNameByEmail(email) {
    const dominio = String(email).split('@')[1];
    return dominio === 'deltax.com.bo' ? 'Delta X' : '';
}
