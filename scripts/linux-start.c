// Linked into the Linux runner by scripts/nsh.mjs, for three things: a desktop entry that would hide TypeDown's own is
// taken away at the start (`clear_entry`), a machine without a graphics card draws without OpenGL (`draw_plainly`), and
// the AppImage can start it with a GTK it brings (`__wrap_readlink`, `forget_brought`).
// The few functions of GTK it calls are declared by hand, so linking needs no development package.
#define _GNU_SOURCE
#include <dirent.h>
#include <dlfcn.h>
#include <fcntl.h>
#include <stddef.h>
#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/ioctl.h>
#include <unistd.h>

extern ssize_t __real_readlink(const char *path, char *to, size_t size);
extern void *g_vfs_get_default(void);
extern void *g_settings_schema_source_get_default(void);
extern void __real_gtk_widget_add_controller(void *widget, void *controller);
extern void g_object_set_data(void *object, const char *key, void *data);
extern size_t gsk_cairo_renderer_get_type(void);
extern size_t __real_gsk_gl_renderer_get_type(void);
extern size_t __real_gsk_vulkan_renderer_get_type(void);
extern void *gdk_display_get_default(void);

// Whether a render node belongs to a graphics card that draws. Virtual machines have a node either way: VirtIO's and
// VMware's drivers, the second one VirtualBox's too, are asked whether the host draws for them. Whatever cannot be
// told counts as a card, and GTK chooses as it always did.
static int draws(const char *node) {
  char path[300], link[300];
  snprintf(path, sizeof path, "/dev/dri/%s", node);
  // A node this person may not open is no use to OpenGL either.
  if (access(path, R_OK | W_OK) != 0) return 0;
  snprintf(link, sizeof link, "/sys/class/drm/%s/device", node);
  if (access(link, F_OK) != 0) return 1;
  strcat(link, "/driver");
  char name[300];
  ssize_t length = readlink(link, name, sizeof name - 1);
  if (length < 0) return 0;
  name[length] = 0;
  const char *driver = strrchr(name, '/') ? strrchr(name, '/') + 1 : name;
  if (!strcmp(driver, "vgem") || !strcmp(driver, "vkms") || !strcmp(driver, "faux_driver")) return 0;
  int virtio = !strcmp(driver, "virtio_gpu");
  if (!virtio && strcmp(driver, "vmwgfx")) return 1;
  int file = open(path, O_RDWR | O_CLOEXEC), able = 1;
  if (file < 0) return 0;
  if (virtio) {
    // DRM_IOCTL_VIRTGPU_GETPARAM: 3D as OpenGL (1), or the contexts Vulkan goes through (6).
    int gl = 1, contexts = 1;
    struct { uint64_t param, value; } ask = { 1, (uintptr_t) &gl }, other = { 6, (uintptr_t) &contexts };
    if (ioctl(file, _IOWR('d', 0x43, ask), &ask) == 0)
      able = gl || (ioctl(file, _IOWR('d', 0x43, other), &other) == 0 && contexts);
  } else {
    // DRM_IOCTL_VMW_GET_PARAM: 3D (1).
    struct { uint64_t value; uint32_t param, pad; } ask = { 1, 1, 0 };
    if (ioctl(file, _IOWR('d', 0x40, ask), &ask) == 0) able = ask.value != 0;
  }
  close(file);
  return able;
}

// Without a graphics card GTK draws through an OpenGL made in software, which loads LLVM and compiles shaders: 80 MiB
// more memory and a slower start than GTK's own drawing with cairo, for the same picture. NVIDIA's own driver and
// Windows' graphics card in WSL have a device of their own beside the render nodes. A renderer named in the
// environment by the person is left to be it.
static int without_card(void) {
  static int known = -1;
  if (known >= 0) return known;
  const char *named = getenv("GSK_RENDERER");
  if ((named && *named) || access("/dev/nvidiactl", F_OK) == 0 || access("/dev/dxg", F_OK) == 0) return known = 0;
  DIR *nodes = opendir("/dev/dri");
  known = 1;
  for (struct dirent *node; nodes && known && (node = readdir(nodes));)
    if (!strncmp(node->d_name, "renderD", 7) && draws(node->d_name)) known = 0;
  if (nodes) closedir(nodes);
  return known;
}

// GTK takes the renderer its display names before it looks at the environment, in every version from 4.14 on. Said
// there, it is for this process alone: a browser or a file manager TypeDown opens knows nothing of it.
static void draw_plainly(void *display) {
  if (without_card()) g_object_set_data(display, "gsk-renderer", "cairo");
}

// NSH opens the graphics card ahead of the first window, with the renderer it takes GTK to choose. Where there is no
// card it is given the plain one, which opens nothing.
size_t __wrap_gsk_gl_renderer_get_type(void) {
  return without_card() ? gsk_cairo_renderer_get_type() : __real_gsk_gl_renderer_get_type();
}
size_t __wrap_gsk_vulkan_renderer_get_type(void) {
  return without_card() ? gsk_cairo_renderer_get_type() : __real_gsk_vulkan_renderer_get_type();
}

// Where the system has no GTK that will do, scripts/AppRun starts TypeDown through a loader, with the GTK the AppImage
// brings. The process is then the loader's, and NSH would look for its files beside that: it is told the program.
static char brought[4096];
__attribute__((constructor)) static void remember_program(void) {
  const char *program = getenv("TYPEDOWN_PROGRAM");
  if (program && strlen(program) < sizeof brought) strcpy(brought, program);
  unsetenv("TYPEDOWN_PROGRAM");
}
ssize_t __wrap_readlink(const char *path, char *to, size_t size) {
  if (!*brought || strcmp(path, "/proc/self/exe")) return __real_readlink(path, to, size);
  size_t length = strlen(brought);
  if (length > size) length = size;
  memcpy(to, brought, length);
  return (ssize_t) length;
}

// What tells the libraries where their modules are is for this process alone. GTK has found its input methods by the
// time a display is open, the others are made to look now, and a browser or a file manager TypeDown opens is not sent
// to the AppImage for its own.
static void forget_brought(void) {
  if (!*brought) return;
  g_vfs_get_default();
  g_settings_schema_source_get_default();
  void (*formats)(void) = (void (*)(void)) dlsym(RTLD_DEFAULT, "gdk_pixbuf_get_formats");
  if (formats) formats();
  for (const char **name = (const char *[]) { "GTK_EXE_PREFIX", "GIO_MODULE_DIR", "GSETTINGS_SCHEMA_DIR",
    "GDK_PIXBUF_MODULE_FILE", NULL }; *name; name++) unsetenv(*name);
}

// Once a display exists, choose cairo on machines without a graphics card and clear the AppImage's module hints so
// child programs do not inherit them.
static void start_display(void) {
  static int done;
  void *display = done ? NULL : gdk_display_get_default();
  if (!display) return;
  done = 1;
  draw_plainly(display);
  forget_brought();
}

// NSH gives the views of a window their controllers before it shows them, so this is early enough.
void __wrap_gtk_widget_add_controller(void *widget, void *controller) {
  __real_gtk_widget_add_controller(widget, controller);
  start_display();
}

// The entry in a person's own folder goes before the one a package installs, and NSH leaves it alone when it starts
// another program. Two of those have no use to an installed TypeDown, and hide its name and icon from the dock: the
// one `nsh run` writes to run the source, which has no icon and is not to be shown, and the one an AppImage wrote
// (scripts/AppRun) that is not there any more. NSH writes the right one a moment later. Any other entry stays.
__attribute__((constructor)) static void clear_entry(void) {
  char path[4096], text[8192], program[4096];
  const char *data = getenv("XDG_DATA_HOME"), *home = getenv("HOME"), *of = data && *data ? data : home;
  if (!of || snprintf(path, sizeof path, "%s%s/applications/com.packr2.typedown.desktop", of,
    of == data ? "" : "/.local/share") >= (int) sizeof path) return;
  FILE *file = fopen(path, "r");
  if (!file) return;
  size_t length = fread(text, 1, sizeof text - 1, file);
  fclose(file);
  text[length] = 0;
  int stale = strstr(text, "\nX-NSH-Development=true") != NULL;
  const char *try = strstr(text, "\nX-TypeDown-AppImage=true") ? strstr(text, "\nTryExec=") : NULL;
  if (try) {
    size_t size = strcspn(try += 9, "\n");
    // A path with a backslash is written escaped: such an entry stays.
    if (size < sizeof program && !memchr(try, '\\', size)) {
      memcpy(program, try, size);
      program[size] = 0;
      stale |= access(program, F_OK) != 0;
    }
  }
  if (stale) unlink(path);
}

// scripts/nsh.mjs looks for this in the finished runner.
__attribute__((used, retain)) const char typedown_start[] = "typedown: linked with linux-start.c";
