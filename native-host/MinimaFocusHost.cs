using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.IO.Pipes;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading.Tasks;
using System.Web.Script.Serialization;

internal static class MinimaFocusHost
{
    private const int MaxMessage = 16384;
    private const int PipeTimeout = 1200;
    private static readonly Encoding Utf8 = new UTF8Encoding(false, true);
    private static readonly JavaScriptSerializer Json = new JavaScriptSerializer { MaxJsonLength = MaxMessage, RecursionLimit = 16 };
    private static readonly Regex ExtensionOrigin = new Regex(@"\Achrome-extension://[a-p]{32}/?\z", RegexOptions.CultureInvariant);
    private static readonly Regex PipeName = new Regex(@"\A\\\\\.\\pipe\\(minima-focus-[a-f0-9]{16,64})\z", RegexOptions.CultureInvariant);
    private static readonly Regex Secret = new Regex(@"\A[A-Za-z0-9_-]{43}\z", RegexOptions.CultureInvariant);
    private static readonly Regex LocalDrive = new Regex(@"\A[A-Za-z]:\\", RegexOptions.CultureInvariant);
    private static readonly HashSet<string> Routes = new HashSet<string>(StringComparer.Ordinal) { "hello", "tab", "correct", "favicon", "site-permissions", "private-settings" };

    private sealed class DeadlineStream : IDisposable
    {
        private readonly NamedPipeClientStream Pipe;
        private readonly DateTime Deadline = DateTime.UtcNow.AddMilliseconds(PipeTimeout);
        public DeadlineStream(string name)
        {
            Pipe = new NamedPipeClientStream(".", name, PipeDirection.InOut, PipeOptions.Asynchronous,
                System.Security.Principal.TokenImpersonationLevel.Anonymous);
        }
        private int Left
        {
            get
            {
                int left = (int)(Deadline - DateTime.UtcNow).TotalMilliseconds;
                if (left <= 0) throw new TimeoutException();
                return left;
            }
        }
        public void Connect() { Pipe.Connect(Left); }
        private int Read(byte[] buffer, int offset, int count)
        {
            Task<int> task = Pipe.ReadAsync(buffer, offset, count);
            if (!task.Wait(Left)) throw new TimeoutException();
            return task.Result;
        }
        public byte[] ReadFrame() { return MinimaFocusHost.ReadFrame(Read); }
        public void Send(byte[] bytes)
        {
            byte[] frame = new byte[4 + bytes.Length];
            Buffer.BlockCopy(BitConverter.GetBytes(bytes.Length), 0, frame, 0, 4);
            Buffer.BlockCopy(bytes, 0, frame, 4, bytes.Length);
            Task task = Pipe.WriteAsync(frame, 0, frame.Length);
            if (!task.Wait(Left)) throw new TimeoutException();
        }
        public void Dispose() { Pipe.Close(); }
    }

    private static byte[] ReadFrame(Func<byte[], int, int, int> read)
    {
        byte[] header = new byte[4];
        int first = read(header, 0, 4);
        if (first == 0) return null;
        ReadExactly(read, header, first);
        int length = BitConverter.ToInt32(header, 0);
        if (length < 2 || length > MaxMessage) throw new InvalidDataException();
        byte[] bytes = new byte[length];
        ReadExactly(read, bytes, 0);
        return bytes;
    }
    private static void ReadExactly(Func<byte[], int, int, int> read, byte[] bytes, int offset)
    {
        while (offset < bytes.Length)
        {
            int count = read(bytes, offset, bytes.Length - offset);
            if (count <= 0) throw new EndOfStreamException();
            offset += count;
        }
    }
    private static void WriteFrame(Stream output, byte[] message)
    {
        byte[] header = BitConverter.GetBytes(message.Length);
        output.Write(header, 0, header.Length);
        output.Write(message, 0, message.Length);
        output.Flush();
    }
    private static Dictionary<string, object> Parse(byte[] bytes)
    {
        if (bytes == null || bytes.Length > MaxMessage) throw new InvalidDataException();
        var parsed = Json.DeserializeObject(Utf8.GetString(bytes)) as Dictionary<string, object>;
        if (parsed == null) throw new InvalidDataException();
        return parsed;
    }
    private static byte[] Encode(object value)
    {
        byte[] bytes = Utf8.GetBytes(Json.Serialize(value));
        if (bytes.Length > MaxMessage) throw new InvalidDataException();
        return bytes;
    }
    private static Dictionary<string, object> ReadFile(string path, int limit)
    {
        using (var file = new FileStream(path, FileMode.Open, FileAccess.Read, FileShare.ReadWrite | FileShare.Delete))
        {
            if (file.Length < 2 || file.Length > limit) throw new InvalidDataException();
            byte[] bytes = new byte[(int)file.Length];
            ReadExactly(file.Read, bytes, 0);
            return Parse(bytes);
        }
    }
    private static object Get(Dictionary<string, object> obj, string key)
    {
        object value;
        return obj.TryGetValue(key, out value) ? value : null;
    }
    private static string Text(Dictionary<string, object> obj, string name)
    {
        return Get(obj, name) as string;
    }
    private static bool WithId(Dictionary<string, object> obj, out int id)
    {
        object value = Get(obj, "id");
        if (value is int && (int)value >= 0) { id = (int)value; return true; }
        id = 0;
        return false;
    }
    private static bool AllowsOrigin(string caller, Dictionary<string, object> manifest)
    {
        var origins = Get(manifest, "allowed_origins") as object[];
        if (origins == null || origins.Length == 0 || origins.Length > 4) return false;
        foreach (object entry in origins)
        {
            string value = entry as string;
            if (value != null && ExtensionOrigin.IsMatch(value) &&
                string.Equals(caller, value.TrimEnd('/'), StringComparison.Ordinal)) return true;
        }
        return false;
    }
    private static byte[] Failure(int requestId, int status)
    {
        return Encode(new { id = requestId, status = status, body = new { block = false } });
    }
    private static byte[] Handle(int id, Dictionary<string, object> request, string origin, string endpointFile)
    {
        if (request.Count != 3 || !Routes.Contains(Text(request, "path") ?? String.Empty) ||
            !(Get(request, "report") is Dictionary<string, object>)) return Failure(id, 400);
        try
        {
            var endpoint = ReadFile(endpointFile, 2048);
            var pipe = PipeName.Match(Text(endpoint, "pipe") ?? String.Empty);
            string secret = Text(endpoint, "secret");
            if (!pipe.Success || secret == null || !Secret.IsMatch(secret)) return Failure(id, 503);
            using (var connection = new DeadlineStream(pipe.Groups[1].Value))
            {
                connection.Connect();
                connection.Send(Encode(new { origin = origin, secret = secret, message = request }));
                byte[] reply = connection.ReadFrame();
                var response = Parse(reply);
                int responseId;
                if (!WithId(response, out responseId) || responseId != id ||
                    !(Get(response, "status") is int) || !(Get(response, "body") is Dictionary<string, object>))
                    return Failure(id, 503);
                return reply;
            }
        }
        catch { return Failure(id, 503); }
    }
    public static int Main(string[] args)
    {
        try
        {
            if (args.Length < 1 || !ExtensionOrigin.IsMatch(args[0])) return 1;
            string origin = args[0].TrimEnd('/');
            string install = AppDomain.CurrentDomain.BaseDirectory;
            if (!AllowsOrigin(origin, ReadFile(Path.Combine(install, "native-host.json"), 8192))) return 1;
            string endpointFile = Text(ReadFile(Path.Combine(install, "desktop-endpoint.json"), 8192), "endpointFile");
            if (String.IsNullOrEmpty(endpointFile) || endpointFile.Length > 1024 || !LocalDrive.IsMatch(endpointFile)) return 1;
            using (Stream input = Console.OpenStandardInput())
            using (Stream output = Console.OpenStandardOutput())
            {
                while (true)
                {
                    byte[] message = ReadFrame(input.Read);
                    if (message == null) return 0;
                    var request = Parse(message);
                    int id;
                    if (!WithId(request, out id)) return 1;
                    WriteFrame(output, Handle(id, request, origin, endpointFile));
                }
            }
        }
        catch { return 1; }
    }
}
