// Read the embedded CMS and verify the signed PE/MSI digest with Windows'
// Subject Interface Package. This never installs a trust root or runs the file.
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;

public static class StudioAuthenticode
{
    const string SpcIndirectData = "1.3.6.1.4.1.311.2.1.4";
    const uint Encoding = 0x10001; // X509_ASN_ENCODING | PKCS_7_ASN_ENCODING

    // mssip.h SIP_SUBJECTINFO with SHA-256 and no additional data.
    [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
    struct Subject {
        public uint size;
        public IntPtr type, handle;
        public string file;
        public IntPtr display;
        public uint reserved, version;
        public IntPtr provider;
        [MarshalAs(UnmanagedType.LPStr)] public string algorithm;
        public uint parameterSize;
        public IntPtr parameters;
        public uint flags, encoding, reserved2, capi, security, index, choice;
        public IntPtr extra, client;
    }

    [DllImport("crypt32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CryptQueryObject(uint type, string path, uint content, uint format,
        uint flags, IntPtr enc, IntPtr kind, IntPtr fmt, IntPtr store, out IntPtr message, IntPtr context);
    [DllImport("crypt32", SetLastError=true)]
    static extern bool CryptMsgGetParam(IntPtr message, uint type, uint index, byte[] buffer, ref int length);
    [DllImport("crypt32")] static extern bool CryptMsgClose(IntPtr message);
    [DllImport("crypt32", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CryptSIPRetrieveSubjectGuid(string path, IntPtr handle, out Guid type);
    [DllImport("crypt32", SetLastError=true)]
    static extern bool CryptDecodeObjectEx(uint encoding, string oid, byte[] bytes, int length,
        uint flags, IntPtr args, IntPtr output, ref int size);
    [DllImport("crypt32", SetLastError=true)]
    static extern bool CryptSIPVerifyIndirectData(ref Subject subject, IntPtr data);

    [DllImport("advapi32.dll", CharSet=CharSet.Unicode, SetLastError=true)]
    static extern bool CryptAcquireContext(out IntPtr provider, string container, string name, int type, uint flags);
    [DllImport("advapi32.dll")] static extern bool CryptReleaseContext(IntPtr provider, uint flags);

    static void Check(bool ok) {
        if (!ok) throw new Win32Exception(Marshal.GetLastWin32Error());
    }

    public static byte[] Read(string path) {
        IntPtr h, z = IntPtr.Zero;
        Check(CryptQueryObject(1, path, 1u << 10, 2, 0, z, z, z, z, out h, z));
        try {
            int size = 0;
            Check(CryptMsgGetParam(h, 29, 0, null, ref size)); // CMSG_ENCODED_MESSAGE
            var bytes = new byte[size];
            Check(CryptMsgGetParam(h, 29, 0, bytes, ref size));
            return bytes;
        } finally { CryptMsgClose(h); }
    }

    public static void VerifyFile(string path, byte[] content) {
        Guid type;
        Check(CryptSIPRetrieveSubjectGuid(path, IntPtr.Zero, out type));
        int size = 0;
        Check(CryptDecodeObjectEx(Encoding, SpcIndirectData, content, content.Length,
            0, IntPtr.Zero, IntPtr.Zero, ref size));
        IntPtr data = Marshal.AllocHGlobal(size);
        var subject = new Subject { size = (uint)Marshal.SizeOf<Subject>(),
            handle = new IntPtr(-1), file = path, encoding = Encoding, algorithm = "2.16.840.1.101.3.4.2.1" };
        try {
            Check(CryptAcquireContext(out subject.provider, null, null, 24, 0xF0000000)); // PROV_RSA_AES, CRYPT_VERIFYCONTEXT
            subject.type = Marshal.AllocHGlobal(16);
            Marshal.StructureToPtr(type, subject.type, false);
            Check(CryptDecodeObjectEx(Encoding, SpcIndirectData, content, content.Length,
                0, IntPtr.Zero, data, ref size));
            Check(CryptSIPVerifyIndirectData(ref subject, data));
        } finally {
            if (subject.provider != IntPtr.Zero) CryptReleaseContext(subject.provider, 0);
            Marshal.FreeHGlobal(data);
            Marshal.FreeHGlobal(subject.type);
        }
    }
}
