using System.Data;
using Microsoft.EntityFrameworkCore;
using Microsoft.Extensions.DependencyInjection;
using Npgsql;
using Omnethry.Kernel;

namespace Omnethry.Infrastructure.Database;

/// <summary>
/// Every module context in a request uses the same connection, so one transaction can span
/// schemas without any module writing another's tables.
/// </summary>
internal sealed class UnitOfWork(
    NpgsqlConnection connection,
    IServiceProvider services,
    IEnumerable<ModuleDatabase> modules) : IUnitOfWork
{
    private readonly List<Action> committed = [];
    private readonly Queue<Func<CancellationToken, Task>> closing = new();
    private bool active;

    public void BeforeCommit(Func<CancellationToken, Task> action)
    {
        if (!active)
        {
            throw new InvalidOperationException("Nothing is being committed.");
        }

        closing.Enqueue(action);
    }

    public void AfterCommit(Action action)
    {
        if (active)
        {
            committed.Add(action);
        }
        else
        {
            action();
        }
    }

    public async Task<T> ExecuteAsync<T>(Func<CancellationToken, Task<T>> work, CancellationToken cancellationToken)
    {
        if (active)
        {
            return await work(cancellationToken);
        }

        var contexts = modules.Select(m => (DbContext)services.GetRequiredService(m.ContextType)).ToList();
        // EF may still hold the connection open from an earlier call. The request scope closes it.
        if (connection.State != ConnectionState.Open)
        {
            await connection.OpenAsync(cancellationToken);
        }

        await using var transaction = await connection.BeginTransactionAsync(cancellationToken);
        foreach (var context in contexts)
        {
            await context.Database.UseTransactionAsync(transaction, cancellationToken);
        }

        active = true;
        try
        {
            var result = await work(cancellationToken);
            while (closing.TryDequeue(out var action))
            {
                await action(cancellationToken);
            }

            await transaction.CommitAsync(cancellationToken);
            committed.ForEach(action => action());
            return result;
        }
        catch
        {
            // Tracked entities would otherwise claim to be saved.
            contexts.ForEach(context => context.ChangeTracker.Clear());
            throw;
        }
        finally
        {
            active = false;
            committed.Clear();
            closing.Clear();
            foreach (var context in contexts)
            {
                await context.Database.UseTransactionAsync(null, CancellationToken.None);
            }
        }
    }
}
