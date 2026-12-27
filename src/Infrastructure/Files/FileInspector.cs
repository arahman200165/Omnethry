using PDFtoImage;
using PDFtoImage.Exceptions;
using SkiaSharp;

namespace Omnethry.Infrastructure.Files;

public enum FileVerdict
{
    Accepted,

    /// <summary>The bytes are not what the file is said to be.</summary>
    TypeMismatch,

    Damaged,

    /// <summary>A picture too large to decode safely.</summary>
    TooManyPixels,
}

/// <param name="Preview">A small JPEG with no metadata, or none where one cannot be made.</param>
public sealed record Inspection(FileVerdict Verdict, byte[]? Preview = null);

/// <summary>
/// Checks that a file is what it claims to be, can be read, and is safe to decode, and draws a small
/// picture of it. It runs outside any database transaction.
/// </summary>
public static class FileInspector
{
    public const string Jpeg = "image/jpeg";
    public const string Png = "image/png";
    public const string Pdf = "application/pdf";

    public static IReadOnlyList<string> Types { get; } = [Jpeg, Png, Pdf];

    /// <summary>Above the largest a phone camera takes by default.</summary>
    public const long MostPixels = 100_000_000;

    private const int PreviewEdge = 512;

    public static Inspection Inspect(string path, string contentType)
    {
        using var file = File.OpenRead(path);
        var head = new byte[1024];
        var read = file.ReadAtLeast(head, head.Length, throwOnEndOfStream: false);
        var start = head.AsSpan(0, read);
        file.Position = 0;
        return contentType switch
        {
            Jpeg => start.StartsWith((ReadOnlySpan<byte>)[0xFF, 0xD8, 0xFF])
                ? Image(file)
                : new Inspection(FileVerdict.TypeMismatch),
            Png => start.StartsWith((ReadOnlySpan<byte>)[0x89, (byte)'P', (byte)'N', (byte)'G', 0x0D, 0x0A, 0x1A, 0x0A])
                ? Image(file)
                : new Inspection(FileVerdict.TypeMismatch),
            // Readers accept a little before the header, so this does too.
            Pdf => start.IndexOf("%PDF-"u8) >= 0
                ? Document(file)
                : new Inspection(FileVerdict.TypeMismatch),
            _ => new Inspection(FileVerdict.TypeMismatch),
        };
    }

    private static Inspection Image(Stream file)
    {
        using var codec = SKCodec.Create(file);
        if (codec is null)
        {
            return new Inspection(FileVerdict.Damaged);
        }

        var size = codec.Info;
        if ((long)size.Width * size.Height > MostPixels)
        {
            return new Inspection(FileVerdict.TooManyPixels);
        }

        // A JPEG can be decoded at a fraction of its size, which is all a preview needs.
        var scaled = codec.GetScaledDimensions(Math.Min(1f, (float)PreviewEdge / Math.Max(size.Width, size.Height)));
        var wanted = new SKImageInfo(scaled.Width, scaled.Height, SKColorType.Rgba8888, SKAlphaType.Premul);
        using var bitmap = new SKBitmap(wanted);
        if (codec.GetPixels(wanted, bitmap.GetPixels()) != SKCodecResult.Success)
        {
            return new Inspection(FileVerdict.Damaged);
        }

        return new Inspection(FileVerdict.Accepted, Picture(bitmap, codec.EncodedOrigin));
    }

    private static Inspection Document(Stream file)
    {
        if (!(OperatingSystem.IsWindows() || OperatingSystem.IsLinux() || OperatingSystem.IsMacOS()))
        {
            return new Inspection(FileVerdict.Accepted);
        }

        try
        {
            using var page = Conversion.ToImage(
                file, page: 0, leaveOpen: true,
                options: new RenderOptions(Width: PreviewEdge, WithAspectRatio: true));
            return new Inspection(FileVerdict.Accepted, Picture(page, SKEncodedOrigin.TopLeft));
        }
        catch (PdfPasswordProtectedException)
        {
            // Kept as it is. There is nothing to draw without the password.
            return new Inspection(FileVerdict.Accepted);
        }
        catch (PdfUnsupportedSecuritySchemeException)
        {
            return new Inspection(FileVerdict.Accepted);
        }
        catch (PdfException)
        {
            return new Inspection(FileVerdict.Damaged);
        }
    }

    /// <summary>Turned the right way up, on white, and small. Encoding afresh leaves the metadata behind.</summary>
    private static byte[] Picture(SKBitmap source, SKEncodedOrigin origin)
    {
        var turned = origin is SKEncodedOrigin.LeftTop or SKEncodedOrigin.RightTop or SKEncodedOrigin.RightBottom
            or SKEncodedOrigin.LeftBottom;
        var (width, height) = turned ? (source.Height, source.Width) : (source.Width, source.Height);
        var scale = Math.Min(1f, (float)PreviewEdge / Math.Max(width, height));
        var info = new SKImageInfo(
            Math.Max(1, (int)(width * scale)), Math.Max(1, (int)(height * scale)), SKColorType.Rgba8888,
            SKAlphaType.Premul);
        using var surface = SKSurface.Create(info);
        var canvas = surface.Canvas;
        canvas.Clear(SKColors.White);
        canvas.Scale(scale);
        var (w, h) = (source.Width, source.Height);
        var turn = origin switch
        {
            SKEncodedOrigin.TopRight => new SKMatrix(-1, 0, w, 0, 1, 0, 0, 0, 1),
            SKEncodedOrigin.BottomRight => new SKMatrix(-1, 0, w, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.BottomLeft => new SKMatrix(1, 0, 0, 0, -1, h, 0, 0, 1),
            SKEncodedOrigin.LeftTop => new SKMatrix(0, 1, 0, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightTop => new SKMatrix(0, -1, h, 1, 0, 0, 0, 0, 1),
            SKEncodedOrigin.RightBottom => new SKMatrix(0, -1, h, -1, 0, w, 0, 0, 1),
            SKEncodedOrigin.LeftBottom => new SKMatrix(0, 1, 0, -1, 0, w, 0, 0, 1),
            _ => SKMatrix.Identity,
        };
        canvas.Concat(in turn);
        using (var image = SKImage.FromBitmap(source))
        {
            canvas.DrawImage(image, 0, 0, new SKSamplingOptions(SKFilterMode.Linear, SKMipmapMode.Linear));
        }

        using var snapshot = surface.Snapshot();
        using var encoded = snapshot.Encode(SKEncodedImageFormat.Jpeg, 80);
        return encoded.ToArray();
    }
}
