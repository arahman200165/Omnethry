using System.Globalization;
using Npgsql;
using NpgsqlTypes;

namespace Omnethry.Modules.Search;

/// <summary>
/// Values for a statement that is put together from parts. A part holds only column names, operators
/// and the names given out here: nothing the owner typed is ever part of the statement's text.
/// </summary>
internal sealed class SqlValues
{
    private readonly List<NpgsqlParameter> parameters = [];
    private readonly Dictionary<(NpgsqlDbType, object), string> names = [];

    public string Add(object value, NpgsqlDbType type)
    {
        // The same value used twice is one parameter, so that equal conditions read the same.
        if (names.TryGetValue((type, value), out var known))
        {
            return known;
        }

        var name = "p" + parameters.Count.ToString(CultureInfo.InvariantCulture);
        parameters.Add(new NpgsqlParameter(name, type) { Value = value });
        names[(type, value)] = "@" + name;
        return "@" + name;
    }

    public string Text(string value) => Add(value, NpgsqlDbType.Text);

    public string Id(Guid value) => Add(value, NpgsqlDbType.Uuid);

    public string Ids(IEnumerable<Guid> values) => Add(values.ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Uuid);

    public string Texts(IEnumerable<string> values) => Add(values.ToArray(), NpgsqlDbType.Array | NpgsqlDbType.Text);

    public NpgsqlCommand Command(NpgsqlConnection connection, string sql)
    {
        var command = new NpgsqlCommand(sql, connection);
        foreach (var parameter in parameters)
        {
            command.Parameters.Add(parameter.Clone());
        }

        return command;
    }
}
