using System.Numerics;
using System.Runtime.InteropServices;
using System.Security.Cryptography;

namespace LedgerNext;

/// <summary>RFC 7914. .NET has no scrypt of its own, and the passwords already saved use it.</summary>
public static class Scrypt
{
    public static byte[] Hash(byte[] password, byte[] salt, int n, int r, int p, int length)
    {
        int size = 128 * r;
        var b = Rfc2898DeriveBytes.Pbkdf2(password, salt, 1, HashAlgorithmName.SHA256, p * size);
        Parallel.For(0, p, i => Mix(b.AsSpan(i * size, size), n, r));
        return Rfc2898DeriveBytes.Pbkdf2(password, b, 1, HashAlgorithmName.SHA256, length);
    }
    static void Mix(Span<byte> block, int n, int r)
    {
        int words = 32 * r;
        uint[] x = MemoryMarshal.Cast<byte, uint>(block).ToArray(), y = new uint[words], v = new uint[n * words]; // little-endian, like every PC
        for (var i = 0; i < n; i++) { x.CopyTo(v.AsSpan(i * words)); Block(x, y, r); (x, y) = (y, x); }
        for (var i = 0; i < n; i++)
        {
            var j = (int)(x[words - 16] & (uint)(n - 1));
            Xor(x, v.AsSpan(j * words, words));
            Block(x, y, r); (x, y) = (y, x);
        }
        MemoryMarshal.AsBytes(x.AsSpan()).CopyTo(block);
    }
    static void Xor(Span<uint> a, ReadOnlySpan<uint> b)
    {
        var va = MemoryMarshal.Cast<uint, Vector<uint>>(a); var vb = MemoryMarshal.Cast<uint, Vector<uint>>(b);
        for (var i = 0; i < va.Length; i++) va[i] ^= vb[i];
        for (var i = va.Length * Vector<uint>.Count; i < a.Length; i++) a[i] ^= b[i];
    }
    static void Block(uint[] b, uint[] y, int r)
    {
        Span<uint> x = stackalloc uint[16];
        b.AsSpan((2 * r - 1) * 16, 16).CopyTo(x);
        for (var i = 0; i < 2 * r; i++) { Xor(x, b.AsSpan(i * 16, 16)); Salsa(x); x.CopyTo(y.AsSpan((i / 2 + (i & 1) * r) * 16, 16)); }
    }
    static void Salsa(Span<uint> b)
    {
        uint x0 = b[0], x1 = b[1], x2 = b[2], x3 = b[3], x4 = b[4], x5 = b[5], x6 = b[6], x7 = b[7], x8 = b[8], x9 = b[9], x10 = b[10], x11 = b[11], x12 = b[12], x13 = b[13], x14 = b[14], x15 = b[15];
        static uint R(uint v, int c) => BitOperations.RotateLeft(v, c);
        for (var i = 0; i < 4; i++)
        {
            x4 ^= R(x0 + x12, 7); x8 ^= R(x4 + x0, 9); x12 ^= R(x8 + x4, 13); x0 ^= R(x12 + x8, 18);
            x9 ^= R(x5 + x1, 7); x13 ^= R(x9 + x5, 9); x1 ^= R(x13 + x9, 13); x5 ^= R(x1 + x13, 18);
            x14 ^= R(x10 + x6, 7); x2 ^= R(x14 + x10, 9); x6 ^= R(x2 + x14, 13); x10 ^= R(x6 + x2, 18);
            x3 ^= R(x15 + x11, 7); x7 ^= R(x3 + x15, 9); x11 ^= R(x7 + x3, 13); x15 ^= R(x11 + x7, 18);
            x1 ^= R(x0 + x3, 7); x2 ^= R(x1 + x0, 9); x3 ^= R(x2 + x1, 13); x0 ^= R(x3 + x2, 18);
            x6 ^= R(x5 + x4, 7); x7 ^= R(x6 + x5, 9); x4 ^= R(x7 + x6, 13); x5 ^= R(x4 + x7, 18);
            x11 ^= R(x10 + x9, 7); x8 ^= R(x11 + x10, 9); x9 ^= R(x8 + x11, 13); x10 ^= R(x9 + x8, 18);
            x12 ^= R(x15 + x14, 7); x13 ^= R(x12 + x15, 9); x14 ^= R(x13 + x12, 13); x15 ^= R(x14 + x13, 18);
        }
        b[0] += x0; b[1] += x1; b[2] += x2; b[3] += x3; b[4] += x4; b[5] += x5; b[6] += x6; b[7] += x7; b[8] += x8; b[9] += x9; b[10] += x10; b[11] += x11; b[12] += x12; b[13] += x13; b[14] += x14; b[15] += x15;
    }
}
