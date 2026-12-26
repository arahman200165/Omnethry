using Omnethry.Infrastructure.Database;
using Omnethry.Kernel;
using Omnethry.Modules.Identity;

namespace Omnethry.Host;

/// <summary>
/// Run at the host's own console: access to the machine is the proof. Codes go to standard output
/// only, never to a log or an address.
/// </summary>
internal static class HostCommands
{
    public const string SetupCode = "setup-code";
    public const string ResetCode = "reset-code";

    public static async Task<int> RunAsync(IServiceProvider services, string command)
    {
        await using var scope = services.CreateAsyncScope();
        if (!await services.GetRequiredService<DatabaseReadiness>().IsReadyAsync(CancellationToken.None))
        {
            await Console.Error.WriteLineAsync("The database is not ready. Start the host once, then try again.");
            return 1;
        }

        var owner = scope.ServiceProvider.GetRequiredService<OwnerService>();
        try
        {
            if (command == SetupCode)
            {
                Console.WriteLine($"Setup code: {await owner.IssueSetupCodeAsync(CancellationToken.None)}");
                Console.WriteLine("It works once and expires in 15 minutes. Enter it on the setup page.");
            }
            else
            {
                var issued = await owner.IssueResetCodeAsync(CancellationToken.None);
                Console.WriteLine($"Reset code: {issued.Code}");
                Console.WriteLine($"Username: {issued.UserName}");
                Console.WriteLine("Every session has been signed out and every phone unpaired. The code works once and expires in 15 minutes.");
                Console.WriteLine("Choose \"Forgot password\" on the sign-in page and enter it there.");
            }

            return 0;
        }
        catch (RequestRefusedException refusal)
        {
            await Console.Error.WriteLineAsync(refusal.Code == "setup.already_claimed"
                ? "This host already has an owner. Use reset-code if you cannot sign in."
                : "This host has no owner yet. Use setup-code to claim it.");
            return 1;
        }
    }
}
