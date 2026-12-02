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

// ==========================================
// COMPRESIÓN DE IMÁGENES ANTES DE SUBIR A STORAGE (< 200-300 KB)
// ==========================================
export async function comprimirImagenSiAplica(file, maxKB = 250) {
    if (!file) return file;
    const esImagen = file.type?.startsWith('image/') || /\.(jpe?g|png|webp|bmp)$/i.test(file.name || '');
    if (!esImagen) return file;

    // Si ya pesa menos de maxKB, no requiere compresión
    if (file.size <= maxKB * 1024) return file;

    // 1. Usar browser-image-compression si está cargado
    if (typeof window !== 'undefined' && window.imageCompression) {
        try {
            const options = {
                maxSizeMB: maxKB / 1024,
                maxWidthOrHeight: 1600,
                useWebWorker: true,
                fileType: file.type || 'image/jpeg'
            };
            const compressed = await window.imageCompression(file, options);
            console.log(`[Compresión Storage] ${file.name}: ${(file.size / 1024).toFixed(0)} KB -> ${(compressed.size / 1024).toFixed(0)} KB`);
            return compressed;
        } catch (err) {
            console.warn('[Compresión Storage] browser-image-compression falló, intentando canvas:', err);
        }
    }

    // 2. Fallback nativo con canvas si la librería no estuviera disponible
    if (typeof document !== 'undefined') {
        try {
            return await comprimirConCanvas(file, maxKB);
        } catch (errCanvas) {
            console.warn('[Compresión Storage] Fallback canvas falló, manteniendo original:', errCanvas);
        }
    }

    return file;
}

function comprimirConCanvas(file, maxKB) {
    return new Promise((resolve) => {
        const img = new Image();
        const reader = new FileReader();
        reader.onload = (e) => {
            img.onload = () => {
                const canvas = document.createElement('canvas');
                let width = img.width;
                let height = img.height;
                const maxDim = 1600;
                if (width > maxDim || height > maxDim) {
                    if (width > height) {
                        height = Math.round((height * maxDim) / width);
                        width = maxDim;
                    } else {
                        width = Math.round((width * maxDim) / height);
                        height = maxDim;
                    }
                }
                canvas.width = width;
                canvas.height = height;
                const ctx = canvas.getContext('2d');
                ctx.drawImage(img, 0, 0, width, height);
                canvas.toBlob((blob) => {
                    if (blob && blob.size < file.size) {
                        resolve(new File([blob], file.name, { type: 'image/jpeg' }));
                    } else {
                        resolve(file);
                    }
                }, 'image/jpeg', 0.78);
            };
            img.onerror = () => resolve(file);
            img.src = e.target.result;
        };
        reader.onerror = () => resolve(file);
        reader.readAsDataURL(file);
    });
}

