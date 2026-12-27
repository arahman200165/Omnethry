using System.Security.Cryptography;
using System.Text;
using SkiaSharp;

namespace Omnethry.IntegrationTests;

/// <summary>Files made for tests. Nothing here came from anyone.</summary>
internal static class SyntheticFiles
{
    public static byte[] Png(int width = 64, int height = 64, int seed = 1) =>
        Image(width, height, seed, SKEncodedImageFormat.Png);

    public static byte[] Jpeg(int width = 64, int height = 64, int seed = 1) =>
        Image(width, height, seed, SKEncodedImageFormat.Jpeg);

    /// <summary>Noise, so that it does not compress to almost nothing.</summary>
    private static byte[] Image(int width, int height, int seed, SKEncodedImageFormat format)
    {
        var random = new Random(seed);
        using var bitmap = new SKBitmap(width, height);
        for (var x = 0; x < width; x++)
        {
            for (var y = 0; y < height; y++)
            {
                bitmap.SetPixel(x, y, new SKColor((byte)random.Next(256), (byte)random.Next(256), (byte)random.Next(256)));
            }
        }

        using var data = bitmap.Encode(format, 90);
        return data.ToArray();
    }

    /// <summary>A PNG that says it is enormous, and holds nothing.</summary>
    public static byte[] EnormousPng()
    {
        var png = Png(1, 1);
        // The width and height are the first two numbers of the header chunk, which has its own checksum.
        WriteBig(png, 16, 30_000);
        WriteBig(png, 20, 30_000);
        WriteBig(png, 29, Crc(png.AsSpan(12, 17)));
        return png;
    }

    private static void WriteBig(byte[] into, int at, uint value)
    {
        for (var i = 0; i < 4; i++)
        {
            into[at + i] = (byte)(value >> (24 - (8 * i)));
        }
    }

    private static uint Crc(ReadOnlySpan<byte> data)
    {
        var crc = 0xFFFFFFFFu;
        foreach (var value in data)
        {
            crc ^= value;
            for (var bit = 0; bit < 8; bit++)
            {
                crc = (crc & 1) != 0 ? (crc >> 1) ^ 0xEDB88320u : crc >> 1;
            }
        }

        return ~crc;
    }

    public static byte[] Pdf(bool locked = false)
    {
        const string content = "BT /F1 24 Tf 72 700 Td (Synthetic page) Tj ET";
        List<string> objects =
        [
            "<< /Type /Catalog /Pages 2 0 R >>",
            "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R "
                + "/Resources << /Font << /F1 5 0 R >> >> >>",
            $"<< /Length {content.Length} >>\nstream\n{content}\nendstream",
            "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
        ];
        if (locked)
        {
            var key = new string('5', 64);
            objects.Add($"<< /Filter /Standard /V 1 /R 2 /O <{key}> /U <{key}> /P -4 >>");
        }

        var text = new StringBuilder("%PDF-1.4\n");
        var offsets = new List<int>();
        for (var i = 0; i < objects.Count; i++)
        {
            offsets.Add(text.Length);
            text.Append(System.Globalization.CultureInfo.InvariantCulture, $"{i + 1} 0 obj\n{objects[i]}\nendobj\n");
        }

        var xref = text.Length;
        text.Append(System.Globalization.CultureInfo.InvariantCulture, $"xref\n0 {objects.Count + 1}\n0000000000 65535 f \n");
        foreach (var offset in offsets)
        {
            text.Append(System.Globalization.CultureInfo.InvariantCulture, $"{offset:D10} 00000 n \n");
        }

        var encrypt = locked
            ? " /Encrypt 6 0 R /ID [<00112233445566778899aabbccddeeff> <00112233445566778899aabbccddeeff>]"
            : string.Empty;
        text.Append(
            System.Globalization.CultureInfo.InvariantCulture,
            $"trailer\n<< /Size {objects.Count + 1} /Root 1 0 R{encrypt} >>\nstartxref\n{xref}\n%%EOF");
        return Encoding.Latin1.GetBytes(text.ToString());
    }

    public static string Digest(ReadOnlySpan<byte> bytes) => Convert.ToHexStringLower(SHA256.HashData(bytes));
}
