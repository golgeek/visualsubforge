// Standalone GtkGLArea control, one process per measurement. No WebKit or VSF.
// GTK main owns GL and the renderer. The Python worker owns client commands.
#include <epoxy/egl.h>
#include <epoxy/gl.h>
#include <gtk/gtk.h>
#include <mpv/render_gl.h>
#include <stdio.h>

static GtkWidget *window;
static GtkGLArea *area;
static mpv_render_context *renderer;
static FILE *trace;
static gint scheduled;
static gint64 pending;
static int immediate, skip;

static void *gl_proc(void *unused, const char *name) {
    return (void *)eglGetProcAddress(name);
}

static gboolean draw(GtkGLArea *widget, GdkGLContext *unused, gpointer data) {
    if (!pending) return TRUE;
    gtk_gl_area_attach_buffers(widget);
    mpv_opengl_fbo fbo = {0, gtk_widget_get_allocated_width(GTK_WIDGET(widget)),
                          gtk_widget_get_allocated_height(GTK_WIDGET(widget)), 0};
    glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &fbo.fbo);
    int flip = 1, block = 0;
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
        {MPV_RENDER_PARAM_FLIP_Y, &flip},
        {MPV_RENDER_PARAM_BLOCK_FOR_TARGET_TIME, &block},
        {MPV_RENDER_PARAM_SKIP_RENDERING, &skip},
        {0}};
    mpv_render_frame_info info = {0};
    mpv_render_param query = {MPV_RENDER_PARAM_NEXT_FRAME_INFO, &info};
    if (mpv_render_context_get_info(renderer, query) < 0) g_error("frame info");
    gint64 before = g_get_monotonic_time();
    if (mpv_render_context_render(renderer, params) < 0) g_error("render");
    gint64 after = g_get_monotonic_time();
    fprintf(trace, "%" G_GINT64_FORMAT ",%" G_GINT64_FORMAT ",%" G_GINT64_FORMAT ",%u\n",
            pending, before, after, (unsigned)info.flags);
    pending = 0;
    return TRUE;
}

static gboolean service(gpointer unused) {
    g_atomic_int_set(&scheduled, 0);
    gtk_gl_area_make_current(area);
    if (mpv_render_context_update(renderer) & MPV_RENDER_UPDATE_FRAME) {
        if (!pending) pending = g_get_monotonic_time();
        if (immediate) draw(area, NULL, NULL);
        else gtk_gl_area_queue_render(area);
    }
    return G_SOURCE_REMOVE;
}

static void ready(void *unused) {
    if (g_atomic_int_compare_and_exchange(&scheduled, 0, 1))
        g_idle_add_full(G_PRIORITY_DEFAULT_IDLE, service, &scheduled, NULL);
}

void control_init(mpv_handle *player, int now, int discard, int scaled, const char *path) {
    immediate = now;
    skip = discard;
    trace = fopen(path, "wx");
    if (!trace) g_error("frame trace");
    gtk_init(NULL, NULL);
    window = gtk_window_new(GTK_WINDOW_TOPLEVEL);
    area = GTK_GL_AREA(gtk_gl_area_new());
    gtk_gl_area_set_required_version(area, 3, 2);
    gtk_gl_area_set_auto_render(area, FALSE);
    // Also exercise the letterboxed surface recorded in the native editor.
    gtk_widget_set_size_request(GTK_WIDGET(area), scaled ? 478 : 640, scaled ? 221 : 360);
    gtk_container_add(GTK_CONTAINER(window), GTK_WIDGET(area));
    g_signal_connect(area, "render", G_CALLBACK(draw), NULL);
    gtk_widget_show_all(window);
    gtk_gl_area_make_current(area);
    if (gtk_gl_area_get_error(area)) g_error("GtkGLArea context");
    g_print("Control GL %s / %s / %dx%d\n", glGetString(GL_VERSION), glGetString(GL_RENDERER),
            gtk_widget_get_allocated_width(GTK_WIDGET(area)),
            gtk_widget_get_allocated_height(GTK_WIDGET(area)));
    int advanced = 1;
    mpv_opengl_init_params gl = {gl_proc, NULL};
    mpv_render_param params[] = {
        {MPV_RENDER_PARAM_API_TYPE, MPV_RENDER_API_TYPE_OPENGL},
        {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &gl},
        {MPV_RENDER_PARAM_ADVANCED_CONTROL, &advanced},
        {0}};
    if (mpv_render_context_create(&renderer, player, params) < 0) g_error("renderer");
    mpv_render_context_set_update_callback(renderer, ready, NULL);
}

static gboolean quit(gpointer unused) {
    gtk_main_quit();
    return G_SOURCE_REMOVE;
}

void control_stop(void) {
    // Called only by the worker, after its last client call.
    g_idle_add(quit, NULL);
}

void control_run(void) {
    gtk_main();
    gtk_gl_area_make_current(area);
    mpv_render_context_set_update_callback(renderer, NULL, NULL);
    if (g_atomic_int_get(&scheduled)) g_idle_remove_by_data(&scheduled);
    mpv_render_context_free(renderer);
    pending = 0;
    gtk_widget_destroy(window);
    if (fclose(trace)) g_error("writing frame trace");
}
