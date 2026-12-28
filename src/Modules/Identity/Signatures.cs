using System.Security.Cryptography;

namespace Omnethry.Modules.Identity;

/// <summary>Checking what a phone signed with a key that stays in its hardware.</summary>
internal static class Signatures
{
    /// <summary>A P-256 public key in the form Android gives it, as base64.</summary>
    public static bool TryReadKey(string publicKey, out byte[] key)
    {
        key = new byte[256];
        if (!Convert.TryFromBase64String(publicKey, key, out var length))
        {
            return false;
        }

        key = key[..length];
        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(key, out var read);
            return read == key.Length && ecdsa.KeySize == 256;
        }
        catch (CryptographicException)
        {
            return false;
        }
    }

    public static bool Verify(byte[] publicKey, byte[] message, string signature)
    {
        var bytes = new byte[256];
        if (!Convert.TryFromBase64String(signature, bytes, out var length))
        {
            return false;
        }

        try
        {
            using var ecdsa = ECDsa.Create();
            ecdsa.ImportSubjectPublicKeyInfo(publicKey, out _);
            return ecdsa.VerifyData(
                message, bytes.AsSpan(0, length), HashAlgorithmName.SHA256, DSASignatureFormat.Rfc3279DerSequence);
        }
        catch (CryptographicException)
        {
            return false;
        }
    }
}
