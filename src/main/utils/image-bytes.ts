// Byte-level checks on encoded image data.

const PNG_SIGNATURE = '89504e470d0a1a0a';

export function isPng(data: Buffer): boolean {
    return data.length >= 8 && data.toString('hex', 0, 8) === PNG_SIGNATURE;
}

export function isJpeg(data: Buffer): boolean {
    return data.length >= 3 && data[0] === 0xff && data[1] === 0xd8 && data[2] === 0xff;
}

// Whether a PNG can contain transparency: an alpha channel in the IHDR color
// type (4 = gray + alpha, 6 = RGBA) or a tRNS chunk ahead of the image data.
export function pngHasAlpha(data: Buffer): boolean {
    if (data.length < 33 || !isPng(data)) return false;
    const colorType = data[25];
    if (colorType === 4 || colorType === 6) return true;
    // Walk the chunks (length, type, data, CRC) until the image data starts.
    let offset = 8;
    while (offset + 8 <= data.length) {
        const length = data.readUInt32BE(offset);
        const type = data.toString('ascii', offset + 4, offset + 8);
        if (type === 'tRNS') return true;
        if (type === 'IDAT' || type === 'IEND') return false;
        offset += 12 + length;
    }
    return false;
}
