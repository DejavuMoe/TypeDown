// Linked into the Linux runner by scripts/nsh.mjs, for five things: a desktop entry that would hide TypeDown's own is
// taken away at the start (`clear_entry`), the window is transparent around its rounded corners (`clear_ground`), a
// GTK theme in a person's own folder does not paint over the fields (`__wrap_gtk_style_context_add_provider`), a
// machine without a graphics card draws without OpenGL (`draw_plainly`), and the AppImage can start it with a GTK it
// brings (`__wrap_readlink`, `forget_brought`).
// The second is https://github.com/longbridge/nsh/issues/7524, fixed after NSH 0.11.0 and in no stable release yet.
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
extern void __real_gtk_style_context_add_provider(void *context, void *provider, unsigned priority);
extern void g_object_unref(void *object);
extern void g_object_set_data(void *object, const char *key, void *data);
extern size_t gsk_cairo_renderer_get_type(void);
extern size_t __real_gsk_gl_renderer_get_type(void);
extern size_t __real_gsk_vulkan_renderer_get_type(void);
extern void *gdk_display_get_default(void);
extern void *gtk_css_provider_new(void);
extern void gtk_css_provider_load_from_data(void *provider, const char *data, ptrdiff_t length);
extern void gtk_style_context_add_provider_for_display(void *display, void *provider, unsigned priority);

// ~/.config/gtk-4.0/gtk.css, where many themes are installed, goes before every sheet of an app, at 800.
enum { ABOVE_USER = 200 };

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

// NSH means a transparent window to have no ground of its own, but its sheet with the theme's ground comes later at the
// same priority, and GTK then takes that one however exact the other is. The corners outside the window's rounding were
// filled with it. The same rule above both, and above a person's own theme, goes first.
static void clear_ground(void) {
  static int done;
  void *display = done ? NULL : gdk_display_get_default();
  if (!display) return;
  done = 1;
  void *provider = gtk_css_provider_new();
  gtk_css_provider_load_from_data(provider, "window.nsh-transparent, window.nsh-transparent .nsh-light, "
    "window.nsh-transparent .nsh-dark { background: none; }", -1);
  gtk_style_context_add_provider_for_display(display, provider, 601 + ABOVE_USER);
  g_object_unref(provider);
  draw_plainly(display);
  forget_brought();
}

// NSH gives the views of a window their controllers before it shows them, so this is early enough.
void __wrap_gtk_widget_add_controller(void *widget, void *controller) {
  __real_gtk_widget_add_controller(widget, controller);
  clear_ground();
}

// NSH gives each field a sheet of its own, which takes GTK's ground and frame away and sets the font and the inks. A
// theme's white ground for text views went over it: the field that takes the keys of the page, one point wide and
// unseen, was a white line over the lower half of the caret, and a formula or front matter was written on white
// (https://github.com/longbridge/nsh/issues/7662). Only the sheets of one field come this way.
void __wrap_gtk_style_context_add_provider(void *context, void *provider, unsigned priority) {
  __real_gtk_style_context_add_provider(context, provider, priority + ABOVE_USER);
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
