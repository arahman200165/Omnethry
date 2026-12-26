using System.Buffers.Text;
using System.Net;
using System.Security.Cryptography;
using System.Security.Cryptography.X509Certificates;
using Microsoft.AspNetCore.DataProtection;

namespace Omnethry.Host.Network;

/// <summary>
/// The host's own key and self-signed certificate. A phone pins the key when it pairs, so the key
/// outlives every certificate made from it. It is kept beside the database, not in it, and is
/// therefore never part of a backup.
/// </summary>
internal sealed partial class HostCertificate(
    IConfiguration configuration, IDataProtectionProvider protection, ILogger<HostCertificate> logger)
{
    private static readonly TimeSpan Lifetime = TimeSpan.FromDays(397);
    private static readonly TimeSpan RenewBefore = TimeSpan.FromDays(30);

    private readonly IDataProtector protector = protection.CreateProtector("Omnethry.Host.Certificate");

    public X509Certificate2? Current { get; private set; }

    /// <summary>SHA-256 of the public key, which is what a phone pins and a browser shows.</summary>
    public string? Fingerprint => Current is null
        ? null
        : Base64Url.EncodeToString(SHA256.HashData(Current.PublicKey.ExportSubjectPublicKeyInfo()));

    private string Folder => configuration["Data:Directory"] is { Length: > 0 } configured
        ? configured
        : Path.Combine(
            Environment.GetFolderPath(
                Environment.SpecialFolder.LocalApplicationData, Environment.SpecialFolderOption.Create),
            "Omnethry");

    /// <summary>A new installation gets a new key; the same one keeps its key for good.</summary>
    public void Load(Guid installationId, IPAddress address, string hostName)
    {
        var path = Path.Combine(Folder, $"host-{installationId:N}.key");
        var stored = Read(path);
        var now = DateTimeOffset.UtcNow;
        if (stored is not null && stored.NotAfter > (now + RenewBefore).LocalDateTime && Names(stored, address, hostName))
        {
            Current = stored;
            return;
        }

        using var key = stored?.GetECDsaPrivateKey() ?? ECDsa.Create(ECCurve.NamedCurves.nistP256);
        var request = new CertificateRequest("CN=Omnethry host", key, HashAlgorithmName.SHA256);
        var names = new SubjectAlternativeNameBuilder();
        names.AddIpAddress(address);
        names.AddDnsName(hostName);
        names.AddDnsName($"{hostName}.local");
        request.CertificateExtensions.Add(names.Build());
        request.CertificateExtensions.Add(new X509BasicConstraintsExtension(false, false, 0, true));
        request.CertificateExtensions.Add(new X509KeyUsageExtension(X509KeyUsageFlags.DigitalSignature, true));
        request.CertificateExtensions.Add(
            new X509EnhancedKeyUsageExtension([new Oid("1.3.6.1.5.5.7.3.1")], false));
        using var issued = request.CreateSelfSigned(now.AddDays(-1), now + Lifetime);

        var exported = issued.Export(X509ContentType.Pfx);
        Directory.CreateDirectory(Folder);
        File.WriteAllBytes(path, protector.Protect(exported));
        if (!OperatingSystem.IsWindows())
        {
            File.SetUnixFileMode(path, UnixFileMode.UserRead | UnixFileMode.UserWrite);
        }

        // Windows cannot serve TLS from a key that exists only in memory, so it is read back.
        Current = X509CertificateLoader.LoadPkcs12(exported, null);
    }

    private X509Certificate2? Read(string path)
    {
        if (!File.Exists(path))
        {
            return null;
        }

        try
        {
            return X509CertificateLoader.LoadPkcs12(
                protector.Unprotect(File.ReadAllBytes(path)), null, X509KeyStorageFlags.Exportable);
        }
        catch (CryptographicException)
        {
            LogUnreadable(logger);
            return null;
        }
    }

    private static bool Names(X509Certificate2 certificate, IPAddress address, string hostName) =>
        certificate.Extensions.OfType<X509SubjectAlternativeNameExtension>().Any(names =>
            names.EnumerateIPAddresses().Contains(address)
            && names.EnumerateDnsNames().Contains(hostName, StringComparer.OrdinalIgnoreCase));

    [LoggerMessage(EventId = 2008, Level = LogLevel.Warning,
        Message = "The host key could not be read and is being replaced; paired phones must pair again")]
    private static partial void LogUnreadable(ILogger logger);
}
