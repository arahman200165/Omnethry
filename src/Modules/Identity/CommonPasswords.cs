namespace Omnethry.Modules.Identity;

/// <summary>
/// Widely published choices of eight or more characters. A short list to stop the obvious; it is
/// not a breach corpus.
/// </summary>
internal static class CommonPasswords
{
    private static readonly HashSet<string> Values = new(StringComparer.OrdinalIgnoreCase)
    {
        "12345678", "123456789", "1234567890", "0123456789", "87654321", "987654321", "0987654321",
        "11223344", "1122334455", "12341234", "123123123", "1234512345", "12344321", "147258369",
        "123654789", "789456123", "1q2w3e4r", "1q2w3e4r5t", "1qaz2wsx", "1qazxsw2", "qazwsxedc",
        "zaq12wsx", "qwertyui", "qwertyuiop", "qwerty123", "qwerty1234", "qwerty12345", "asdfghjkl",
        "asdfasdf", "zxcvbnm123", "q1w2e3r4", "q1w2e3r4t5", "abcd1234", "abc12345", "abc123456",
        "a1b2c3d4", "aa123456", "password", "password1", "password12", "password123", "password1234",
        "password!", "passw0rd", "passw0rd1", "p@ssword", "p@ssw0rd", "p@ssw0rd1", "pa55word",
        "pass1234", "passpass", "mypassword", "newpassword", "changeme", "changeme123", "letmein1",
        "letmein123", "welcome1", "welcome123", "iloveyou", "iloveyou1", "sunshine", "sunshine1",
        "princess", "princess1", "football", "football1", "baseball", "baseball1", "superman",
        "batman123", "trustno1", "whatever", "starwars", "computer", "computer1", "internet",
        "michelle", "jennifer", "michael1", "jordan23", "liverpool", "chelsea1", "arsenal1",
        "monkey123", "dragon123", "master123", "shadow123", "killer123", "admin123", "admin1234",
        "admin12345", "administrator", "root1234", "toor1234", "test1234", "testtest", "guest123",
        "default1", "secret123", "access14", "freedom1", "hello123", "helloworld", "charlie1",
        "donald123", "summer2023", "summer2024", "summer2025", "summer2026", "winter2024",
        "winter2025", "winter2026", "spring2025", "spring2026", "autumn2026", "january1",
        "omnethry", "omnethry1", "omnethry123", "correcthorsebatterystaple",
    };

    public static bool Contains(string password) => Values.Contains(password);
}
