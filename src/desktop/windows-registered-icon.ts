import {execFile} from 'node:child_process';
import {win32} from 'node:path';
import {activityPng, type ActivityPng} from '../core/activity-identity';

type IconRequest = {appId?:string;handle?:string;pid?:number};

// Windows' shell image factory and window icons are queried in a bounded child
// process so a slow shell extension or a hung window cannot freeze Electron.
const bridge = String.raw`
$ErrorActionPreference='Stop'
$payload=[Console]::In.ReadLine() | ConvertFrom-Json
$source=@'
using System;
using System.Drawing;
using System.Drawing.Drawing2D;
using System.Drawing.Imaging;
using System.IO;
using System.Runtime.InteropServices;
using System.Globalization;

public static class MinimaActivityArtwork {
  [StructLayout(LayoutKind.Sequential)]
  private struct Size { public int Width, Height; }

  [StructLayout(LayoutKind.Sequential, CharSet=CharSet.Unicode)]
  private struct StockIcon {
    public uint Size;
    public IntPtr Icon;
    public int SystemImage, IconIndex;
    [MarshalAs(UnmanagedType.ByValTStr, SizeConst=260)] public string Path;
  }

  [StructLayout(LayoutKind.Sequential)]
  private struct Dib {
    public uint HeaderSize;
    public int Width, Height;
    public ushort Planes, Bits;
    public uint Compression, SizeImage;
    public int X, Y;
    public uint Used, Important;
  }

  [ComImport, InterfaceType(ComInterfaceType.InterfaceIsIUnknown), Guid("BCC18B79-BA16-442F-80C4-8A59C30C463B")]
  private interface ImageFactory {
    [PreserveSig] int GetImage(Size size, uint flags, out IntPtr bitmap);
  }

  [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern int SHCreateItemFromParsingName(string name, IntPtr context, ref Guid iid, [MarshalAs(UnmanagedType.Interface)] out ImageFactory factory);
  [DllImport("shell32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern int SHGetStockIconInfo(int id, uint flags, ref StockIcon data);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern IntPtr LoadIconW(IntPtr instance, IntPtr icon);
  [DllImport("user32.dll", ExactSpelling=true)]
  private static extern IntPtr CopyIcon(IntPtr icon);
  [DllImport("user32.dll", ExactSpelling=true)]
  private static extern bool DestroyIcon(IntPtr icon);
  [DllImport("user32.dll", ExactSpelling=true)]
  private static extern uint GetWindowThreadProcessId(IntPtr hwnd, out uint pid);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern IntPtr SendMessageTimeoutW(IntPtr hwnd, uint msg, UIntPtr wp, IntPtr lp, uint flags, uint milliseconds, out UIntPtr result);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern UIntPtr GetClassLongPtrW(IntPtr hwnd, int index);
  [DllImport("user32.dll", CharSet=CharSet.Unicode, ExactSpelling=true)]
  private static extern uint GetClassLongW(IntPtr hwnd, int index);
  [DllImport("user32.dll", ExactSpelling=true)]
  private static extern IntPtr GetDC(IntPtr hwnd);
  [DllImport("user32.dll", ExactSpelling=true)]
  private static extern int ReleaseDC(IntPtr hwnd, IntPtr dc);
  [DllImport("gdi32.dll", ExactSpelling=true)]
  private static extern bool DeleteObject(IntPtr obj);
  [DllImport("gdi32.dll", ExactSpelling=true)]
  private static extern int GetDIBits(IntPtr dc, IntPtr bitmap, uint start, uint lines, [Out] byte[] data, ref Dib info, uint usage);

  private static string Png(Image image) {
    using(var output=new Bitmap(32,32,PixelFormat.Format32bppArgb)) {
      using(var graphics=Graphics.FromImage(output)) {
        graphics.CompositingMode=CompositingMode.SourceCopy;
        graphics.InterpolationMode=InterpolationMode.HighQualityBicubic;
        double scale=Math.Min(32.0/image.Width,32.0/image.Height);
        int width=Math.Max(1,(int)Math.Round(image.Width*scale)), height=Math.Max(1,(int)Math.Round(image.Height*scale));
        graphics.DrawImage(image,new Rectangle((32-width)/2,(32-height)/2,width,height));
      }
      using(var stream=new MemoryStream()) {
        output.Save(stream,ImageFormat.Png);
        return Convert.ToBase64String(stream.ToArray());
      }
    }
  }

  private static string PngFromIcon(IntPtr handle) {
    if(handle==IntPtr.Zero)return null;
    using(var icon=Icon.FromHandle(handle))
    using(var image=icon.ToBitmap())return Png(image);
  }

  private static string PngFromShellBitmap(IntPtr handle) {
    using(var dimensions=Image.FromHbitmap(handle)) {
      int width=dimensions.Width,height=dimensions.Height;
      if(width<1||height<1||width>256||height>256)return null;
      byte[] pixels=new byte[width*height*4];
      var info=new Dib{HeaderSize=(uint)Marshal.SizeOf(typeof(Dib)),Width=width,Height=-height,Planes=1,Bits=32};
      var dc=GetDC(IntPtr.Zero);
      if(dc==IntPtr.Zero)return Png(dimensions);
      try {
        if(GetDIBits(dc,handle,0,(uint)height,pixels,ref info,0)!=height)return Png(dimensions);
      } finally {ReleaseDC(IntPtr.Zero,dc);}
      bool alpha=false;
      for(int i=3;i<pixels.Length;i+=4)if(pixels[i]!=0){alpha=true;break;}
      if(!alpha)return Png(dimensions);
      using(var transparent=new Bitmap(width,height,PixelFormat.Format32bppPArgb)) {
        BitmapData data=transparent.LockBits(new Rectangle(0,0,width,height),ImageLockMode.WriteOnly,PixelFormat.Format32bppPArgb);
        try {
          for(int y=0;y<height;y++)Marshal.Copy(pixels,y*width*4,IntPtr.Add(data.Scan0,y*data.Stride),width*4);
        } finally { transparent.UnlockBits(data); }
        return Png(transparent);
      }
    }
  }

  private static string ShellIcon(string appId) {
    if(String.IsNullOrEmpty(appId))return null;
    ImageFactory factory=null;
    IntPtr handle=IntPtr.Zero;
    try {
      var iid=typeof(ImageFactory).GUID;
      if(SHCreateItemFromParsingName("shell:AppsFolder\\"+appId,IntPtr.Zero,ref iid,out factory)<0||factory==null)return null;
      if(factory.GetImage(new Size{Width=32,Height=32},4,out handle)<0||handle==IntPtr.Zero)return null; // SIIGBF_ICONONLY
      return PngFromShellBitmap(handle);
    } catch { return null; }
    finally {
      if(handle!=IntPtr.Zero)DeleteObject(handle);
      if(factory!=null)Marshal.ReleaseComObject(factory);
    }
  }

  private static bool OwnsWindow(IntPtr hwnd,uint pid) {
    uint observed;
    return pid!=0&&hwnd!=IntPtr.Zero&&GetWindowThreadProcessId(hwnd,out observed)!=0&&observed==pid;
  }
  private static IntPtr ToPtr(UIntPtr value) {
    return IntPtr.Size==8?new IntPtr(unchecked((long)value.ToUInt64())):new IntPtr(unchecked((int)value.ToUInt32()));
  }
  private static string PngFromOwnedWindowIcon(IntPtr hwnd,uint pid,IntPtr handle) {
    if(handle==IntPtr.Zero||!OwnsWindow(hwnd,pid))return null;
    IntPtr copy=CopyIcon(handle);
    if(copy==IntPtr.Zero)return null;
    try { return OwnsWindow(hwnd,pid)?PngFromIcon(copy):null; } catch { return null; } finally { DestroyIcon(copy); }
  }
  private static string WindowIcon(string hwndValue,uint pid,string defaultIcon,string stockIcon) {
    ulong bits;
    if(!UInt64.TryParse(hwndValue,NumberStyles.None,CultureInfo.InvariantCulture,out bits)
      ||bits==0||(IntPtr.Size==4&&bits>UInt32.MaxValue))return null;
    var hwnd=ToPtr(new UIntPtr(bits));
    if(!OwnsWindow(hwnd,pid))return null;
    foreach(uint size in new uint[]{2,0,1}){
      UIntPtr result;
      if(!OwnsWindow(hwnd,pid))return null;
      if(SendMessageTimeoutW(hwnd,0x7F,new UIntPtr(size),IntPtr.Zero,0x22,45,out result)==IntPtr.Zero)continue; // WM_GETICON
      var image=PngFromOwnedWindowIcon(hwnd,pid,ToPtr(result));
      if(IsCustom(image,defaultIcon,stockIcon))return image;
    }
    foreach(int index in new int[]{-34,-14}) { // GCLP_HICONSM, GCLP_HICON
      if(!OwnsWindow(hwnd,pid))return null;
      var result=IntPtr.Size==8?GetClassLongPtrW(hwnd,index):new UIntPtr(GetClassLongW(hwnd,index));
      var image=PngFromOwnedWindowIcon(hwnd,pid,ToPtr(result));
      if(IsCustom(image,defaultIcon,stockIcon))return image;
    }
    return null;
  }
  private static bool IsCustom(string icon,string defaultIcon,string stockIcon) {
    return !String.IsNullOrEmpty(icon)&&icon!=defaultIcon&&icon!=stockIcon;
  }
  private static string StockApplicationIcon(){
    var info=new StockIcon{Size=(uint)Marshal.SizeOf(typeof(StockIcon))};
    if(SHGetStockIconInfo(2,0x100,ref info)<0||info.Icon==IntPtr.Zero)return null; // SIID_APPLICATION, SHGSI_ICON
    try { return PngFromIcon(info.Icon); } finally { DestroyIcon(info.Icon); }
  }
  public static string Read(string appId,string hwnd,uint pid){
    var defaultIcon=PngFromIcon(LoadIconW(IntPtr.Zero,new IntPtr(32512))); // IDI_APPLICATION (shared)
    var stockIcon=StockApplicationIcon();
    var shell=ShellIcon(appId);
    if(IsCustom(shell,defaultIcon,stockIcon))return shell;
    return WindowIcon(hwnd,pid,defaultIcon,stockIcon);
  }
}
'@
Add-Type -TypeDefinition $source -ReferencedAssemblies 'System.Drawing.dll'
$icon=[MinimaActivityArtwork]::Read([string]$payload.appId,[string]$payload.handle,[uint32]$payload.pid)
if($icon){[Console]::Out.Write($icon)}
`;

const validId=/^[A-Za-z0-9][A-Za-z0-9._!+{}-]{0,179}$/;
const validHandle=/^[1-9]\d{0,19}$/;
const maxHandle=0xffff_ffff_ffff_ffffn;
let running=0;
const waiting:(()=>void)[]=[];
const encoded=Buffer.from(bridge,'utf16le').toString('base64');

export async function resolveWindowsRegisteredIcon(input:IconRequest):Promise<ActivityPng|undefined>{
  if(process.platform!=='win32')return;
  const {appId,handle,pid}=input;
  const request:IconRequest={};
  if(appId&&validId.test(appId))request.appId=appId;
  if(handle&&validHandle.test(handle)&&BigInt(handle)<=maxHandle&&pid&&Number.isInteger(pid)&&pid>0&&pid<=0xffff_ffff) {
    request.handle=handle;
    request.pid=pid;
  }
  if((!request.appId&&!request.handle)||waiting.length>=12)return;
  return new Promise(resolve=>{
    const start=()=>{
      running++;
      let settled=false;
      const finish=(icon?:ActivityPng)=>{
        if(settled)return;
        settled=true;
        running--;
        resolve(icon);
        waiting.shift()?.();
      };
      try {
        const powershell=win32.join(process.env.SystemRoot??'C:\\Windows','System32','WindowsPowerShell','v1.0','powershell.exe');
        const child=execFile(powershell,['-NoLogo','-NoProfile','-NonInteractive','-STA','-EncodedCommand',encoded],
          {windowsHide:true,timeout:6500,maxBuffer:16_384},(error,stdout)=>{
            finish(error?undefined:activityPng('data:image/png;base64,'+stdout.trim()));
          });
        child.stdin?.on('error',()=>{/* execFile callback handles process failures */});
        child.stdin?.end(JSON.stringify(request)+'\n');
      } catch {finish();}
    };
    if(running<2)start();
    else waiting.push(start);
  });
}
