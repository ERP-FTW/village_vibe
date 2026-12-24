import { useSeoMeta } from '@unhead/react';
import { Link } from 'react-router-dom';
import { useCurrentUser } from "@/hooks/useCurrentUser";
import { MyTribes } from "@/components/tribes/MyTribes";
import { LoginArea } from "@/components/auth/LoginArea";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";

/** The tribes dashboard, at /my-tribes. The front page is the village feed. */
const Index = () => {
  const { user } = useCurrentUser();

  useSeoMeta({
    title: 'My Tribes - Village Vibe',
    description: 'The tribes you created or joined on Village Vibe.',
  });

  // The dashboard is about one account, so a guest is asked to log in.
  if (!user) {
    return (
      <div className="container mx-auto px-4 py-8">
        <Card className="max-w-md mx-auto border-dashed">
          <CardContent className="py-12 px-8 text-center space-y-6">
            <div className="space-y-2">
              <h1 className="text-2xl font-bold">My Tribes</h1>
              <p className="text-muted-foreground">
                Log in to see the tribes you created or joined.
              </p>
            </div>
            <LoginArea className="max-w-60 mx-auto" />
            <Button asChild variant="link">
              <Link to="/tribes">Browse public tribes</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // Logged-in users see their tribes dashboard
  return (
    <div className="container mx-auto px-4 py-8">
      <div className="max-w-6xl mx-auto space-y-8">
        <div className="text-center space-y-2">
          <h1 className="text-4xl font-bold tracking-tight bg-gradient-to-r from-purple-600 to-pink-600 bg-clip-text text-transparent">
            🏘️ Village Vibe
          </h1>
          <p className="text-xl text-muted-foreground">
            Your Communities
          </p>
        </div>

        <MyTribes />

        <div className="pt-8 text-sm text-muted-foreground text-center">
          <p>
            Vibed with{" "}
            <a
              href="https://soapbox.pub/mkstack"
              className="underline hover:text-foreground"
              target="_blank"
              rel="noopener noreferrer"
            >
              MKStack
            </a>
          </p>
        </div>
      </div>
    </div>
  );
};

export default Index;
