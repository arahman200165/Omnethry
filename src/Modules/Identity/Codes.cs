using System.Security.Cryptography;
using System.Text;

namespace Omnethry.Modules.Identity;

/// <summary>Codes a person copies by hand. The alphabet leaves out look-alike letters.</summary>
internal static class Codes
{
    /// <summary>60 bits, for codes that live 15 minutes.</summary>
    public const int HostCodeLength = 12;

    /// <summary>40 bits, for a code that lives 5 minutes and is burned after 5 wrong guesses.</summary>
    public const int PairingCodeLength = 8;

    /// <summary>80 bits, enough for a fast hash to protect a code that lives for years.</summary>
    public const int RecoveryCodeLength = 16;

    private const string Alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

    public static string Generate(int length) =>
        string.Join('-', RandomNumberGenerator.GetString(Alphabet, length).Chunk(4).Select(group => new string(group)));

    public static string Normalize(string input) => new(
    [
        .. input.ToUpperInvariant()
            .Where(c => c != '-' && !char.IsWhiteSpace(c))
            .Select(c => c switch { 'O' => '0', 'I' or 'L' => '1', _ => c }),
    ]);

    public static byte[] Hash(string value) => SHA256.HashData(Encoding.UTF8.GetBytes(value));
}
