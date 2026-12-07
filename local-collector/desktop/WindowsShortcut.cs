using System;
using System.IO;
using System.Runtime.InteropServices;
using System.Runtime.InteropServices.ComTypes;
using System.Text;

public static class SelectionWorkbenchShortcut
{
    // COM methods must follow the order in shobjidl_core.h, including unused slots.
    [ComImport, Guid("000214F9-0000-0000-C000-000000000046")]
    [InterfaceType(ComInterfaceType.InterfaceIsIUnknown)]
    private interface IShellLinkW
    {
        void GetPath([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder buffer, int size, IntPtr findData, uint flags);
        void GetIDList(out IntPtr list);
        void SetIDList(IntPtr list);
        void GetDescription([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder buffer, int size);
        void SetDescription([MarshalAs(UnmanagedType.LPWStr)] string description);
        void GetWorkingDirectory([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder buffer, int size);
        void SetWorkingDirectory([MarshalAs(UnmanagedType.LPWStr)] string path);
        void GetArguments([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder buffer, int size);
        void SetArguments([MarshalAs(UnmanagedType.LPWStr)] string arguments);
        void GetHotkey(out short key);
        void SetHotkey(short key);
        void GetShowCmd(out int mode);
        void SetShowCmd(int mode);
        void GetIconLocation([Out, MarshalAs(UnmanagedType.LPWStr)] StringBuilder buffer, int size, out int index);
        void SetIconLocation([MarshalAs(UnmanagedType.LPWStr)] string path, int index);
        void SetRelativePath([MarshalAs(UnmanagedType.LPWStr)] string path, uint reserved);
        void Resolve(IntPtr window, uint flags);
        void SetPath([MarshalAs(UnmanagedType.LPWStr)] string path);
    }

    public static void Create(string destination, string executable, string workingDirectory)
    {
        var clsid = new Guid("00021401-0000-0000-C000-000000000046");
        var instance = Activator.CreateInstance(Type.GetTypeFromCLSID(clsid, true));
        string staged = Path.Combine(Path.GetDirectoryName(destination), Guid.NewGuid().ToString("N") + ".lnk");
        try
        {
            var link = (IShellLinkW)instance;
            link.SetPath(executable);
            link.SetWorkingDirectory(workingDirectory);
            link.SetArguments(@"-NoProfile -NonInteractive -WindowStyle Hidden -Command ""& .\node.exe .\desktop.mjs""");
            link.SetShowCmd(7);
            ((IPersistFile)instance).Save(staged, true);
            if (File.Exists(destination))
                File.Replace(staged, destination, null);
            else
                File.Move(staged, destination);
        }
        finally
        {
            Marshal.FinalReleaseComObject(instance);
            File.Delete(staged);
        }
    }
}
