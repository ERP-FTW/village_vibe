import { useState } from "react";
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { useNostrPublish } from "@/hooks/useNostrPublish";
import { useUploadFile } from "@/hooks/useUploadFile";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Card, CardContent } from "@/components/ui/card";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
import { useToast } from "@/hooks/useToast";
import { Upload, Loader2 } from "lucide-react";
import { newTribeTags } from "@/lib/tribes";
import { TribeAccessSettings } from "./TribeAccessSettings";

interface CreateTribeDialogProps {
  /** The element that opens the dialog. Leave it out when the dialog is opened with `open`. */
  children?: React.ReactNode;
  /** Open state, when the page controls it (for example to open the form after a login). */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}

export function CreateTribeDialog({ children, open: controlledOpen, onOpenChange }: CreateTribeDialogProps) {
  const { user } = useCurrentUser();
  const { mutateAsync: createEvent, isPending: isCreating } = useNostrPublish();
  const { mutateAsync: uploadFile, isPending: isUploading } = useUploadFile();
  const { toast } = useToast();
  
  // Opening only shows the form. Nothing is signed or sent before Create Tribe is pressed.
  const [ownOpen, setOwnOpen] = useState(false);
  const open = controlledOpen ?? ownOpen;
  const setOpen = onOpenChange ?? setOwnOpen;
  const [formData, setFormData] = useState({
    name: '',
    description: '',
    location: '',
    image: '',
    isPublic: true,
    isOpen: true,
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    
    if (!user) {
      toast({
        title: "Error",
        description: "You must be logged in to create a tribe",
        variant: "destructive",
      });
      return;
    }

    if (!formData.name.trim()) {
      toast({
        title: "Error", 
        description: "Tribe name is required",
        variant: "destructive",
      });
      return;
    }

    try {
      // Generate a unique identifier for the tribe
      const dTag = `tribe-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;
      
      const tags = newTribeTags({
        dTag,
        creator: user.pubkey,
        name: formData.name.trim(),
        description: formData.description.trim() || undefined,
        location: formData.location.trim() || undefined,
        image: formData.image.trim() || undefined,
        listed: formData.isPublic,
        open: formData.isOpen,
      });

      await createEvent({
        kind: 34550, // Community Definition (NIP-72)
        content: formData.description.trim(),
        tags,
      });

      toast({
        title: "Success! 🎉",
        description: "Your tribe has been created",
      });

      setOpen(false);
      setFormData({
        name: '',
        description: '',
        location: '',
        image: '',
        isPublic: true,
        isOpen: true,
      });
    } catch (error) {
      console.error('Error creating tribe:', error);
      toast({
        title: "Error",
        description: "Failed to create tribe. Please try again.",
        variant: "destructive",
      });
    }
  };

  const handleImageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    try {
      const [[, url]] = await uploadFile(file);
      setFormData(prev => ({ ...prev, image: url }));
      toast({
        title: "Success",
        description: "Image uploaded successfully",
      });
    } catch (error) {
      console.error('Error uploading image:', error);
      toast({
        title: "Error",
        description: "Failed to upload image",
        variant: "destructive",
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      {children && (
        <DialogTrigger asChild>
          {children}
        </DialogTrigger>
      )}
      {/* Taller than a phone screen: the form scrolls inside the dialog, down to its buttons. */}
      <DialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Create New Tribe 🌟</DialogTitle>
          <DialogDescription>
            Nothing is published until you press Create Tribe.
          </DialogDescription>
        </DialogHeader>
        
        <form onSubmit={handleSubmit} className="space-y-6">
          {/* Image Upload */}
          <div className="space-y-2">
            <Label>Tribe Image</Label>
            <div className="flex items-center gap-4">
              <Avatar className="h-16 w-16">
                <AvatarImage src={formData.image} alt="Tribe" />
                <AvatarFallback>
                  {formData.name.slice(0, 2).toUpperCase() || 'TR'}
                </AvatarFallback>
              </Avatar>
              <div className="flex-1">
                <Label htmlFor="image-upload" className="cursor-pointer">
                  <Card className="border-dashed border-2 hover:border-primary/50 transition-colors">
                    <CardContent className="py-4 px-6 text-center">
                      {isUploading ? (
                        <div className="flex items-center justify-center gap-2">
                          <Loader2 className="h-4 w-4 animate-spin" />
                          <span className="text-sm">Uploading...</span>
                        </div>
                      ) : (
                        <div className="flex items-center justify-center gap-2">
                          <Upload className="h-4 w-4" />
                          <span className="text-sm">Upload Image</span>
                        </div>
                      )}
                    </CardContent>
                  </Card>
                </Label>
                <input
                  id="image-upload"
                  type="file"
                  accept="image/*"
                  onChange={handleImageUpload}
                  className="hidden"
                  disabled={isUploading}
                />
              </div>
            </div>
          </div>

          {/* Basic Info */}
          <div className="space-y-4">
            <div className="space-y-2">
              <Label htmlFor="name">Tribe Name *</Label>
              <Input
                id="name"
                value={formData.name}
                onChange={(e) => setFormData(prev => ({ ...prev, name: e.target.value }))}
                placeholder="e.g., Vibe Coders"
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="description">Description</Label>
              <Textarea
                id="description"
                value={formData.description}
                onChange={(e) => setFormData(prev => ({ ...prev, description: e.target.value }))}
                placeholder="What's your tribe about?"
                rows={3}
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="location">Location (Optional)</Label>
              <Input
                id="location"
                value={formData.location}
                onChange={(e) => setFormData(prev => ({ ...prev, location: e.target.value }))}
                placeholder="e.g., San Francisco, CA"
              />
            </div>
          </div>

          {/* Settings */}
          <TribeAccessSettings
            listed={formData.isPublic}
            open={formData.isOpen}
            onListedChange={(checked) => setFormData(prev => ({ ...prev, isPublic: checked }))}
            onOpenChange={(checked) => setFormData(prev => ({ ...prev, isOpen: checked }))}
          />

          <div className="flex gap-2">
            <Button type="button" variant="outline" onClick={() => setOpen(false)} className="flex-1">
              Cancel
            </Button>
            <Button type="submit" disabled={isCreating || isUploading} className="flex-1">
              {isCreating ? (
                <>
                  <Loader2 className="h-4 w-4 mr-2 animate-spin" />
                  Creating...
                </>
              ) : (
                'Create Tribe'
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}